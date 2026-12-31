import { defineConfig, presetAttributify, presetIcons, presetUno } from 'unocss'

export default defineConfig({
  content: {
    pipeline: {
      include: [
        /\.(vue|svelte|[jt]sx|mdx?|astro|elm|php|phtml|html)($|\?)/,
        'src/**/*.{js,ts}',
      ],
    },
  },
  blocklist: [
    /^i-carbon-(sprout|restaurant|compass)-(0|farmHasClaim|travelHasClaim)$/,
    /^i-fas-circle-notch-(function|string|return)$/,
  ],
  shortcuts: [
    // Keep existing class names while snapping spacing utilities to the 4px grid.
    [/^((?:gap|[pm][xytrbl]?|space-[xy])-)([0-3]\.[25])$/, ([, prefix, size]) => prefix + Math.ceil(Number(size))],
    {
      'i-carbon-list-blocked': 'i-fas-ban',
      'i-carbon-user-offline': 'i-fas-user-slash',
      'i-carbon-leaf': 'i-fas-leaf',
      'i-carbon-crown': 'i-fas-crown',
      'i-carbon-circle': 'i-fas-circle',
    },
  ],
  presets: [
    presetUno(),
    presetAttributify(),
    presetIcons({
      scale: 1.2,
      warn: true,
      safelist: [
        'i-fas-ban',
        'i-fas-user-slash',
        'i-fas-leaf',
        'i-fas-crown',
        'i-fas-circle',
        'i-fas-circle-notch',
      ],
      collections: {
        carbon: () => import('@iconify-json/carbon/icons.json').then(i => i.default),
        fas: () => import('@iconify-json/fa-solid/icons.json').then(i => i.default),
        'svg-spinners': () => import('@iconify-json/svg-spinners/icons.json').then(i => i.default),
      },
    }),
  ],
})
