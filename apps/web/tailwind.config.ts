import type { Config } from 'tailwindcss';

// Every colour is a role, defined once per theme in app/globals.css. Screens
// name roles, never shades, so neither theme is a patched copy of the other.
const role = (name: string) => `var(--${name})`;

const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    screens: { sm: '560px', md: '760px', lg: '1080px', xl: '1360px', '2xl': '1600px' },
    extend: {
      colors: {
        ground: role('ground'), surface: role('surface'), sunk: role('sunk'), plate: role('plate'),
        ink: role('ink'), soft: role('soft'), mute: role('mute'), line: role('line'), edge: role('edge'),
        act: role('act'), 'on-act': role('on-act'),
        cliq: role('cliq'), myntra: role('myntra'), ajio: role('ajio'),
        win: role('win'), 'win-bg': role('win-bg'), lose: role('lose'), 'lose-bg': role('lose-bg'),
        focus: role('focus'), warn: role('warn'), 'warn-bg': role('warn-bg'),
        stage: role('stage'), 'on-stage': role('on-stage'), 'stage-soft': role('stage-soft'),
      },
      fontFamily: { sans: ['var(--font-sans)', 'system-ui', 'sans-serif'] },
      borderRadius: { sm: '6px', DEFAULT: '10px', lg: '16px', xl: '24px' },
      boxShadow: { lift: 'var(--shadow-lift)', float: 'var(--shadow-float)' },
    },
  },
  plugins: [],
};
export default config;
