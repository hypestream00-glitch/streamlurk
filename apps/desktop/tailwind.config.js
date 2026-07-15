/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/renderer/**/*.{ts,tsx,html}'],
  theme: {
    extend: {
      colors: {
        base: '#0f1117',
        surface: '#161b22',
        elevated: '#1b222c',
        border: '#2c3642',
        panel: '#11161d',
        primary: {
          DEFAULT: '#7CFF00',
          dark: '#5FCB00',
          glow: '#65ff9e'
        },
        premium: {
          DEFAULT: '#F2C94C',
          dark: '#C99A2E'
        }
      },
      fontFamily: {
        sans: ['Manrope', 'Segoe UI Variable', 'Segoe UI', 'sans-serif'],
        display: ['Space Grotesk', 'Manrope', 'sans-serif']
      },
      boxShadow: {
        glow: '0 0 0 1px rgba(124,255,0,0.08), 0 18px 60px rgba(0,0,0,0.45), 0 0 36px rgba(124,255,0,0.08)',
        panel: '0 28px 70px rgba(0,0,0,0.34)',
        inset: 'inset 0 1px 0 rgba(255,255,255,0.06)'
      },
      backgroundImage: {
        'hero-grid': 'linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px)'
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0', transform: 'translateY(4px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' }
        },
        float: {
          '0%, 100%': { transform: 'translate3d(0, 0, 0)', opacity: '0.3' },
          '50%': { transform: 'translate3d(0, -10px, 0)', opacity: '1' }
        },
        toast: {
          '0%': { opacity: '0', transform: 'translateY(-12px) scale(0.98)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)' }
        },
        pulseGlow: {
          '0%, 100%': { boxShadow: '0 0 0 0 rgba(124,255,0,0.18)' },
          '50%': { boxShadow: '0 0 0 8px rgba(124,255,0,0)' }
        }
      },
      animation: {
        fadeIn: 'fadeIn 0.28s ease-out',
        float: 'float 6s ease-in-out infinite',
        toast: 'toast 0.24s ease-out',
        pulseGlow: 'pulseGlow 1.8s ease-out infinite'
      }
    }
  },
  plugins: []
};
