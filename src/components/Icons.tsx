import type { SVGProps } from 'react';

const base = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
type P = SVGProps<SVGSVGElement> & { size?: number };
const mk = (paths: React.ReactNode, filled = false) =>
  function Icon({ size = 16, ...p }: P) {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" {...(filled ? { fill: 'currentColor', 'aria-hidden': true } : base)} {...p}>
        {paths}
      </svg>
    );
  };

export const ILogo = mk(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 9h18M8 5v4M16 5v4" /></>);
export const IUndo = mk(<><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 010 12h-3" /></>);
export const IRedo = mk(<><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 000 12h3" /></>);
export const IDownload = mk(<path d="M12 4v11M7 10l5 5 5-5M5 20h14" />);
export const IUpload = mk(<path d="M12 16V5M7 10l5-5 5 5M5 20h14" />);
export const ILink = mk(<><path d="M10 14a5 5 0 007 0l3-3a5 5 0 00-7-7l-1 1" /><path d="M14 10a5 5 0 00-7 0l-3 3a5 5 0 007 7l1-1" /></>);
export const IPlus = mk(<path d="M12 5v14M5 12h14" />);
export const IToStart = mk(<path d="M6 5v14M18 6l-9 6 9 6z" />);
export const IBack = mk(<path d="M11 6l-7 6 7 6zM20 6l-7 6 7 6z" />);
export const IFwd = mk(<path d="M4 6l7 6-7 6zM13 6l7 6-7 6z" />);
export const IPlay = mk(<path d="M7 5l12 7-12 7z" />, true);
export const IPause = mk(<><rect x="6" y="5" width="4" height="14" /><rect x="14" y="5" width="4" height="14" /></>, true);
export const ISpeaker = mk(<><path d="M4 9h4l5-4v14l-5-4H4z" /><path d="M16.5 9a4 4 0 010 6" /></>);
export const IMuted = mk(<><path d="M4 9h4l5-4v14l-5-4H4z" /><path d="M17 9l5 6M22 9l-5 6" /></>);
export const ISelect = mk(<path d="M5 3l14 8-6 1.5L10 19z" />);
export const ISplit = mk(<><circle cx="6" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M8.5 7.5L20 18M8.5 16.5L20 6" /></>);
export const ITrash = mk(<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />);
export const IMagnet = mk(<path d="M6 3v8a6 6 0 0012 0V3M6 7h4M14 7h4" />);
export const ICheck = mk(<><circle cx="12" cy="12" r="9" /><path d="M8 12.5l3 3 5-6" /></>);
export const IWarn = mk(<><path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18v.5" /></>);
export const IClose = mk(<path d="M6 6l12 12M18 6L6 18" />);
export const IRange = mk(<><path d="M4 4v16M20 4v16" /><rect x="7" y="8" width="10" height="8" rx="1" strokeDasharray="2 2" /></>);
