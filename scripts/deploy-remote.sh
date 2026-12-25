#!/usr/bin/env bash
# Executed over a pinned SSH connection. Never replace compose settings or data.
set -Eeuo pipefail
action=$1 rev=$2 port=$3 rel=$4 old=${5:-}
[[ $rev =~ ^[0-9a-f]{40}$ && $port =~ ^[0-9]+$ ]]
[[ $rel =~ ^/opt/qq-farm-releases/deploy-[0-9a-f]{7}-[0-9]{14}-[0-9a-f]{6}$ ]]
cd /opt/qq-farm
image=qq-farm:${rev:0:7}
prev=$rel/previous
pkg=$rel/package
files=(core/src core/test core/scripts core/client.js core/capture-server.js core/package.json core/Dockerfile web/dist web/package.json package.json pnpm-lock.yaml pnpm-workspace.yaml)
fail() { echo "ERROR: $*" >&2; exit 1; }
compose() { docker compose -f compose.yaml "$@"; }
status() { docker inspect -f '{{.State.Health.Status}}' "$1"; }
current() { docker inspect -f '{{.Config.Image}}' "$(compose ps -q app)"; }
# Alpine uses BusyBox, which lacks GNU --quiet. Keep failures visible and
# propagate the checksum command's status through the pipe (set -o pipefail).
check_sums() {
    "$@" -c - | awk '!/: OK$/ { print > "/dev/stderr" }'
}
check() {
    local cid
    cid=$(compose ps -q app)
    [[ -n $cid && $(status "$cid") == healthy && $(current) == "$1" ]] || return 1
    [[ $(compose config --images) == "$1" ]] || return 1
    [[ $(docker inspect -f '{{.Image}}' "$cid") == "$(docker image inspect -f '{{.Id}}' "$1")" ]] || return 1
    [[ $(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/app/core/data"}}{{.Source}}{{end}}{{end}}' "$cid") == /opt/qq-farm-data ]] || return 1
    local hash url
    hash=$(sha256sum web/dist/index.html | cut -d' ' -f1) || return 1
    printf '%s  web/dist/index.html\n' "$hash" |
        check_sums docker exec -i -w /app "$cid" sha256sum || return 1
    for url in http://127.0.0.1:13007/ "https://127.0.0.1:$port/"; do
        # HTTPS terminates on this server. The SSH host key is pinned by the client.
        [[ $(curl --max-time 10 -kfSs "$url" | sha256sum | cut -d' ' -f1) == "$hash" ]] || return 1
    done
    echo "OK $1 healthy, data mount and HTTP/HTTPS verified"
}
verify() {
    check "$image" || return 1
    [[ $(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image") == "$rev" ]] || return 1
    [[ $(docker inspect -f '{{.RestartCount}}' "$(compose ps -q app)") == 0 ]] || return 1
}
start() {
    compose up -d --no-deps --no-build --pull never app || return 1
    for attempt in {1..45}; do
        if check "$1" 2>/dev/null; then return 0; fi
        sleep 2
    done
    return 1
}
restore() {
    local path
    echo "Restoring $old from $prev"
    for path in "${files[@]}" DEPLOYED_VERSION compose.yaml; do
        if [[ -e $prev/$path || -f $prev/$path.absent ]]; then
            if [[ -e $path ]]; then mv "$path" "$rel/failed/$path" || return 1; fi
            if [[ -e $prev/$path ]]; then mv "$prev/$path" "$path" || return 1; fi
        fi
    done
    start "$old" || return 1
    echo "Restored $old"
}

if [[ $action == check ]]; then
    test -d /opt/qq-farm-releases
    command -v flock >/dev/null
    running=$(current)
    [[ $running =~ ^qq-farm:[a-z0-9._-]+$ ]] || fail "Unexpected image"
    check "$running" || fail "Live preflight failed"
    echo "$running"
    exit 0
fi

# Lock the same directory across concurrent publish attempts, including rollback.
exec 9< /opt/qq-farm
flock -n 9 || fail "Another deployment is running"
if [[ $action == verify ]]; then
    verify || fail "Live revision verification failed"
    exit 0
fi
[[ $old =~ ^qq-farm:[a-z0-9._-]+$ && $old != "$image" ]]
if [[ $action == rollback ]]; then
    [[ $(current) == "$image" && -f $prev/compose.yaml && $(cat "$rel/old-image") == "$old" ]]
    restore || fail "Rollback failed: inspect $prev"
    exit 0
fi
check "$old" || fail "Live version changed or is not healthy"
if [[ $action == prepare ]]; then
    expected=$6 base=$7
    cd "$rel"
    echo "$expected  release.tar.gz" | check_sums sha256sum
    mkdir package
    tar -xzf release.tar.gz -C package
    cd package
    check_sums sha256sum < SHA256SUMS
    unlink "$rel/release.tar.gz"
    grep -E '  (core/(src/|test/|scripts/|client.js|capture-server.js|package.json)|web/dist/|package.json)' SHA256SUMS > ../runtime.sha256
    build=(docker build --pull=false --label "org.opencontainers.image.revision=$rev" -t "$image")
    if [[ $base =~ ^[0-9a-f]{7}$ ]] && docker image inspect "qq-farm:$base" >/dev/null 2>&1; then
        # Keep the layer depth constant. Clear obsolete code only inside the new image.
        cat > Dockerfile <<'EOF'
ARG BASE
FROM ${BASE}
RUN rm -rf /app/core/src /app/core/test /app/core/scripts /app/web/dist
COPY package.json /app/
COPY core/ /app/core/
COPY web/dist/ /app/web/dist/
EOF
        build+=(--network=none --build-arg "BASE=qq-farm:$base")
    else
        build+=(-f core/Dockerfile)
    fi
    "${build[@]}" . > ../build.log 2>&1 || fail "See $rel/build.log"
    check_sums docker run --rm --network none -i -w /app --entrypoint sha256sum "$image" < ../runtime.sha256
    docker run --rm --network none -e FARM_DATA_DIR=/tmp/qq-farm-test -w /app/core --entrypoint node "$image" \
        --test --test-reporter=dot test/recommended-features.test.js test/extra-features.test.js \
        test/close-friend.test.js test/farm-land-display.test.js test/snow-village-activity.test.js \
        test/pet-travel-analyzer.test.js test/pet-travel-orchestrator.test.js test/panel-actions.test.js \
        test/pasture-lab-and-goldbean.test.js test/dog-skill-gifts.test.js test/pcqq-fixes-20261225.test.js
    docker image inspect -f '{{.Id}}' "$image" > ../ready
    echo "Prepared $image"
    exit 0
fi

[[ $action == apply && -s $rel/ready && ! -e $prev ]]
[[ $(cat "$rel/ready") == "$(docker image inspect -f '{{.Id}}' "$image")" ]]
[[ $(grep -Fxc "    image: $old" compose.yaml) == 1 ]] || fail "Unexpected compose format"
(cd "$pkg" && check_sums sha256sum < SHA256SUMS)
mkdir -p "$prev"/{core,web} "$rel"/failed/{core,web}
echo "$old" > "$rel/old-image"
cp -p compose.yaml "$pkg/compose.yaml"
sed "s|^    image: .*|    image: $image|" compose.yaml > "$pkg/compose.yaml"
printf '%s (main)\n' "$rev" > "$pkg/DEPLOYED_VERSION"
for path in "${files[@]}" DEPLOYED_VERSION compose.yaml; do
    [[ ! -L $path && -e $pkg/$path ]] || fail "Unexpected path: $path"
done
trap 'rc=$?; trap - EXIT; restore || echo "ROLLBACK FAILED: $prev" >&2; exit "$rc"' EXIT
trap 'exit 1' HUP INT TERM
for path in "${files[@]}" DEPLOYED_VERSION compose.yaml; do
    if [[ -e $path ]]; then mv "$path" "$prev/$path"; else touch "$prev/$path.absent"; fi
    mv "$pkg/$path" "$path"
done
[[ $(compose config --images) == "$image" ]]
start "$image"
check_sums docker exec -i -w /app "$(compose ps -q app)" sha256sum < "$rel/runtime.sha256"
verify
trap - EXIT HUP INT TERM
echo "Published $image. Backup: $prev"
