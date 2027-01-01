export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Bricolage Grotesque Variable"', '"Bricolage Grotesque"', 'system-ui', 'sans-serif'],
        sans: ['"Figtree Variable"', 'Figtree', 'system-ui', 'sans-serif'],
      },
      colors: {
        cream: '#FFE4BD',
        ink: '#1F2A1E',
        secondary: '#465044',
        cta: '#C73A1D',
        success: '#17734A',
        marigold: '#F5B301',
        pink: '#F27BA5',
      },
    },
  },
  plugins: [],
};
