/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        'accent-cyan':    '#00f0ff',
        'accent-violet':  '#8b5cf6',
        'accent-pink':    '#f472b6',
        'accent-emerald': '#34d399',
      },
      fontFamily: {
        sora:  ['Sora', 'sans-serif'],
        inter: ['Inter', 'sans-serif'],
        mono:  ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        'glow-cyan':   '0 0 28px rgba(0,240,255,0.2)',
        'glow-violet': '0 0 28px rgba(139,92,246,0.22)',
        'btn-hover':   '0 8px 30px rgba(0,240,255,0.3)',
      },
    },
  },
  plugins: [],
}
