/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        cream: {
          50: '#FCFBF7',
          100: '#F7F4EC',
          200: '#EFE9D9',
          300: '#E2D8C0',
        },
        forest: {
          50: '#ECF5F0',
          100: '#D2E7DC',
          200: '#A6D0BA',
          400: '#46926C',
          500: '#276B4A',
          600: '#1B4D35',
          700: '#143C29',
          800: '#0E2B1D',
          900: '#081B12',
        },
        amberwarm: {
          50: '#FFF9EC',
          100: '#FDECC8',
          200: '#FAD78C',
          400: '#F0A830',
          500: '#D98218',
          600: '#B5630D',
          700: '#8E4909',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
