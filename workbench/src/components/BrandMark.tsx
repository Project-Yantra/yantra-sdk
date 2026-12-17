import React from 'react';

export interface BrandMarkProps {
  title: string;
  subtitle?: string;
  size?: 'sm' | 'md' | 'lg';
  inverted?: boolean;
}

export const BrandMark: React.FC<BrandMarkProps> = ({
  title,
  subtitle,
  size = 'md',
  inverted = false,
}) => {
  const fontSizes: Record<'sm' | 'md' | 'lg', string> = {
    sm: '1.15rem',
    md: '1.45rem',
    lg: '2.05rem',
  };

  return (
    <div style={{ display: 'inline-flex', flexDirection: 'column' }}>
      <span
        style={{
          fontFamily: "'EB Garamond', Georgia, serif",
          fontSize: fontSizes[size],
          fontWeight: 600,
          letterSpacing: '0.14em',
          textTransform: 'uppercase',
          lineHeight: 1.05,
          color: inverted ? '#FAF8F3' : '#1C1E21',
          display: 'inline-flex',
          alignItems: 'baseline',
        }}
      >
        {title}
        <span
          aria-hidden="true"
          style={{
            color: '#D8522B',
            fontWeight: 700,
            marginLeft: '1px',
          }}
        >
          .
        </span>
      </span>
      {subtitle && (
        <span
          style={{
            fontFamily: "'Space Mono', monospace",
            fontSize: '0.66rem',
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
            color: inverted ? '#EFECE4' : '#5C4033',
            marginTop: '2px',
          }}
        >
          {subtitle}
        </span>
      )}
    </div>
  );
};
