import React from 'react';

/**
 * Símbolo da plataforma Casillas (mesmo desenho de Casillas-landing/assets/simbolo.svg).
 * Fica embutido no código para funcionar também no HTML offline.
 */
export const CasillasSimbolo: React.FC<{ className?: string; title?: string }> = ({
  className = 'h-7 w-auto',
  title,
}) => {
  const gradId = React.useId();
  return (
    <svg
      viewBox="0 0 236 200"
      className={className}
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ff9a3c" />
          <stop offset="1" stopColor="#e8661a" />
        </linearGradient>
      </defs>
      <path d="M137.5,60.1 A62,62 0 1 0 137.5,139.9" fill="none" stroke={`url(#${gradId})`} strokeWidth="36" />
      <polygon points="150,82 168,100 150,118 132,100" fill="#2f81f7" />
      <rect x="178" y="72" width="24" height="9" rx="4.5" fill="#f0883e" />
      <rect x="178" y="95.5" width="46" height="9" rx="4.5" fill="#2f81f7" />
      <rect x="178" y="119" width="34" height="9" rx="4.5" fill="#2f81f7" />
    </svg>
  );
};

/** Símbolo + nome "Casillas Fábrica". */
export const CasillasMarca: React.FC<{ className?: string; tamanho?: 'sm' | 'md' | 'lg'; claro?: boolean }> = ({
  className = '',
  tamanho = 'md',
  claro = false,
}) => {
  const simbolo = tamanho === 'lg' ? 'h-10 w-auto' : tamanho === 'sm' ? 'h-6 w-auto' : 'h-7 w-auto';
  const texto = tamanho === 'lg' ? 'text-2xl' : tamanho === 'sm' ? 'text-base' : 'text-lg';
  const cor = claro ? 'text-white' : 'text-slate-900 dark:text-slate-50';
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <CasillasSimbolo className={simbolo} />
      <span className={`font-extrabold tracking-tight leading-none ${texto} ${cor}`}>
        Casillas <span className="text-amber-500">Fábrica</span>
      </span>
    </span>
  );
};
