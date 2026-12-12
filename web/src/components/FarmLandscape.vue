<template>
  <svg class="farm-landscape" viewBox="0 0 720 300" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="farm-sky" x2="0" y2="1">
        <stop stop-color="var(--zenith)" />
        <stop offset=".65" stop-color="var(--horizon)" />
      </linearGradient>
      <g id="farm-tree">
        <path d="M-2 0v-28h4V0" fill="var(--ink)" />
        <path d="M0-10C-18-9-6-64 0-65S18-10 0-10" fill="var(--pine)" />
        <path d="M0-65Q-2-26 4-11C-14-4-8-54 0-65" fill="var(--ink)" opacity=".48" />
      </g>
      <g id="farm-sail">
        <path d="M0 0V-68" stroke="var(--ink)" stroke-width="3" />
        <path d="M1-68H14L8-18H1Z" fill="#fff9e6" />
        <path d="M1-68H14L8-18H1ZM1-60H13M1-52H12M1-44H11M1-36H10M1-28H9" fill="none" stroke="var(--roof)" />
      </g>
    </defs>
    <path fill="url(#farm-sky)" d="M0 0H720V300H0Z" />
    <g fill="#ffefb6">
      <circle cx="429" cy="95" r="68" opacity=".1" />
      <circle cx="429" cy="95" r="46" opacity=".22" />
      <circle cx="429" cy="95" r="32" />
    </g>
    <path class="night-sky" fill="#fff" d="M296 66l2 5 5 2-5 2-2 5-2-5-5-2 5-2Zm210-30 1 4 4 1-4 1-1 4-1-4-4-1 4-1ZM670 72l1 4 4 1-4 1-1 4-1-4-4-1 4-1ZM378 35h3v3h-3zM453 48h2v2h-2zM517 101h3v3h-3zM642 31h3v3h-3z" />
    <path fill="#fff" class="clouds" d="M215 98q8-12 29-12 26-48 65-8 21-6 32 12l55 8ZM459 137q9-9 34-9 23-34 53-7 25-4 39 16ZM620 89q25-5 34-17 31-32 58-4l8 1v20Z" />
    <path d="M322 123q8 0 11 6 3-6 10-7m6-12q6-1 9 4 2-5 7-6" stroke="var(--roof)" stroke-width="2" fill="none" />
    <path fill="var(--ridge)" d="M0 179Q212 190 300 141C377 98 421 182 490 158S643 110 720 130V300H0Z" />
    <path fill="var(--hill)" d="M0 190Q240 136 360 176T620 159Q685 138 720 153V300H0Z" />
    <use href="#farm-tree" transform="translate(663 184) scale(.9)" />
    <use href="#farm-tree" transform="translate(681 181) scale(.6)" />
    <use href="#farm-tree" transform="translate(480 202) scale(.65)" />
    <path fill="var(--pasture)" d="M0 234Q320 224 509 193T720 175V300H0Z" />
    <g transform="translate(588 93)">
      <path d="M-16 0H16L29 91H-29Z" fill="var(--wall)" />
      <path d="M0 0H16L29 91H12Z" fill="var(--shade)" />
      <path d="M-22 4Q-20-11 0-21 19-12 22 4Z" fill="var(--roof)" />
      <path d="M-5 48V37a5 5 0 0 1 10 0V48ZM-8 91V74a8 8 0 0 1 16 0V91Z" fill="var(--ink)" />
      <path d="M-3 46V37a3 3 0 0 1 6 0V46Z" fill="var(--window)" />
      <g transform="rotate(32)">
        <use v-for="n in 4" :key="n" href="#farm-sail" :transform="`rotate(${90 * n})`" />
      </g>
      <circle r="6" fill="var(--ink)" />
      <circle r="3" fill="#ffda8e" />
    </g>
    <g transform="translate(509 164)">
      <path d="M-22 7 0-16 23 7V34H-22Z" fill="var(--wall)" />
      <path d="M22 6H72V34H22Z" fill="var(--shade)" />
      <path d="M47-9V-25H55V-9" fill="var(--roof)" />
      <path d="M-28 9 0-21H52L78 9H21L0-14-21 9Z" fill="var(--roof)" />
      <path d="M-6 34V15H6V34M33 16h9v11h-9zm18 0h9v11h-9z" fill="var(--window)" stroke="var(--ink)" stroke-width="2" />
      <circle r="4" fill="var(--window)" stroke="var(--ink)" stroke-width="2" />
    </g>
    <use href="#farm-tree" transform="translate(634 194) scale(1.25)" />
    <use href="#farm-tree" transform="translate(617 196) scale(.72)" />
    <path fill="var(--field)" d="M0 214Q254 164 373 192T720 207V300H0Z" />
    <path d="M240 300Q318 227 439 207M328 300Q385 230 462 211M420 300Q460 239 491 212M520 300Q549 237 522 216M658 300Q644 235 564 217" fill="none" stroke="var(--hill)" stroke-width="8" opacity=".5" />
    <path fill="var(--pine)" d="M416 300Q550 192 720 182V300Z" />
    <path d="M564 231q68-29 156-36m-156 46q68-29 156-36m-148 18v24m28-34v24m29-32v22m30-29v23m30-28v23" fill="none" stroke="var(--wall)" stroke-width="4" />
    <path fill="var(--ink)" d="M720 217q-37-5-67 28-91-8-161 55h228Z" />
  </svg>
</template>

<style scoped>
.farm-landscape {
  --zenith: #9bc9fc;
  --horizon: #fff6db;
  --ridge: #bcd4e5;
  --hill: #83afda;
  --pasture: #97d4c4;
  --field: #79bad0;
  --pine: #428ca1;
  --ink: #22517b;
  --roof: #30599d;
  --wall: #fffbef;
  --shade: #d9e4f3;
  --window: #ffc96f;
  display: block;
  pointer-events: none;
}
.night-sky { opacity: 0; }
.clouds { opacity: .72; }
.dark .farm-landscape {
  --zenith: #111e44;
  --horizon: #677eb6;
  --ridge: #475e97;
  --hill: #324e87;
  --pasture: #3c7192;
  --field: #284479;
  --pine: #1b3b67;
  --ink: #0c1f40;
  --roof: #1c3463;
  --wall: #cfdaf6;
  --shade: #90a9dc;
  --window: #ffe595;
}
.dark .night-sky { opacity: 1; }
.dark .clouds { opacity: .1; }
</style>
