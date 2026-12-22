/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['Plus Jakarta Sans', 'Segoe UI', 'system-ui', 'sans-serif'],
        sans: ['DM Sans', 'Segoe UI', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      colors: {
        navy: { 900: '#172B4D', 800: '#1E365F', 700: '#274475' },
        accent: { 600: '#3978D5', 700: '#2D63B5' },
        canvas: '#F3F5F9',
        surface: '#FFFFFF',
        muted: '#64748B',
        hairline: '#E2E8F0',
      },
    },
  },
  plugins: [],
};
