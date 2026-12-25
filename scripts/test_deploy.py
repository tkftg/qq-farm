"""Offline rollout tests. No SSH connection, filesystem modification or Docker required."""
import unittest
from unittest.mock import Mock

from deploy import deploy


class RolloutTests(unittest.TestCase):
    def setUp(self):
        self.hosts = []
        self.events = []
        for name in ["106", "47"]:
            host = Mock(old="qq-farm:abcdef0", rev="1234567")
            host.name = name
            host.prepare.side_effect = lambda *_args, n=name: self.events.append((n, "prepare"))
            host.run.side_effect = lambda action, *_args, n=name: self.events.append((n, action))
            self.hosts.append(host)

    def publish(self):
        deploy(self.hosts, "package", "base")

    def test_both_prepared_before_switch(self):
        self.publish()
        self.assertEqual(self.events, [
            ("106", "prepare"), ("47", "prepare"), ("106", "apply"),
            ("47", "apply"), ("106", "verify"), ("47", "verify"),
        ])

    def test_prepare_failure_switches_neither(self):
        self.hosts[1].prepare.side_effect = RuntimeError("build failed")
        with self.assertRaises(RuntimeError):
            self.publish()
        for host in self.hosts:
            host.run.assert_not_called()

    def test_second_apply_failure_rolls_back_first(self):
        self.hosts[1].run.side_effect = RuntimeError("unhealthy")
        with self.assertRaises(RuntimeError):
            self.publish()
        self.hosts[0].run.assert_called_with("rollback", "qq-farm:abcdef0")

    def test_failed_final_verification_rolls_back_in_reverse(self):
        def fail_verify(action, *_):
            self.events.append(("47", action))
            if action == "verify":
                raise RuntimeError("failed")
        self.hosts[1].run.side_effect = fail_verify
        with self.assertRaises(RuntimeError):
            self.publish()
        self.assertEqual(self.events[-2:], [("47", "rollback"), ("106", "rollback")])

    def test_already_current_only_verifies(self):
        for host in self.hosts:
            host.old = "qq-farm:1234567"
        self.publish()
        self.assertEqual(self.events, [("106", "verify"), ("47", "verify")])


if __name__ == "__main__":
    unittest.main()
