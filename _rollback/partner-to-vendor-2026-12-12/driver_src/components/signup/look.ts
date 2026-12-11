// The vendor app's colours and spacing, so the sign-up forms look the same as its Add driver and Register vehicle forms.
export const colors = {
  primary: '#D82035', primaryDark: '#B81C2A', primarySoft: '#FFF0F2', primaryBorder: '#F7CDD3',
  ink: '#171B24', text: '#424B5A', muted: '#6F7785', faint: '#8B919C',
  border: '#E7EAF0', divider: '#F1F2F5', bg: '#F6F7F9', white: '#FFFFFF',
  success: '#167A50', successSoft: '#E9F7EF', successBorder: '#DDEFE4',
  warning: '#946000', warningSoft: '#FFF5DE', warningBorder: '#F3DFAE',
  field: '#D8DFE9',
} as const;
export const radius = { sm: 8, md: 10, lg: 16, xl: 18, pill: 999 } as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
