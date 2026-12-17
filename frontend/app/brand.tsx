import type { ReactNode, SVGProps } from 'react';

type IconName = 'pipeline' | 'attendance' | 'chat' | 'integrations' | 'refresh' | 'logout' | 'arrow' | 'check' | 'clock' | 'users' | 'plus' | 'trash' | 'alert' | 'whatsapp' | 'instagram' | 'shopee' | 'menu';

export function CardiMark({ className = 'h-10 w-10' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 44 44" fill="none" aria-hidden="true">
      <rect width="44" height="44" rx="9" fill="currentColor" />
      <path d="M11 21.5a11 11 0 1 1 3.3 7.8L9 31l1.6-5.5A10.9 10.9 0 0 1 11 21.5Z" fill="#141414" />
      <path d="M13.2 21.4h4l2.1-4 3.1 9 2.4-6 1.7 3h3" stroke="#ededed" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="34.5" cy="10" r="4.5" fill="#a3a3a3" />
    </svg>
  );
}

export function Icon({ name, className = 'h-5 w-5', ...props }: SVGProps<SVGSVGElement> & { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    pipeline: <><rect x="3" y="4" width="5" height="16" rx="1" /><rect x="10" y="4" width="5" height="11" rx="1" /><rect x="17" y="4" width="4" height="7" rx="1" /></>,
    attendance: <><rect x="3.5" y="5" width="17" height="16" rx="3" /><path d="M8 3.5v3M16 3.5v3M3.5 9.5h17M8 14h3M8 17h7" /></>,
    chat: <><path d="M20.5 11.5a8.3 8.3 0 0 1-8.7 8.2 9.6 9.6 0 0 1-4-.9L3 20l1.3-4.1a8 8 0 0 1-1.4-4.4A8.3 8.3 0 0 1 11.5 3h.6a8.3 8.3 0 0 1 8.4 8v.5Z" /><path d="M8 11.5h7M8 15h4" /></>,
    integrations: <><path d="M9 7H6a3 3 0 0 0 0 6h3M15 11h3a3 3 0 0 0 0-6h-3M8 9h8M8 15h8M9 17H6a3 3 0 0 1 0-6h3M15 13h3a3 3 0 0 1 0 6h-3" /></>,
    refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.5 9a7 7 0 0 1 11.8-2L20 12M4 12l2.7 5a7 7 0 0 0 11.8-2" /></>,
    logout: <><path d="M10 17l5-5-5-5M15 12H3" /><path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6" /></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    users: <><path d="M16 20v-1.5a4.5 4.5 0 0 0-4.5-4.5h-3A4.5 4.5 0 0 0 4 18.5V20M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM16 3.3a3.5 3.5 0 0 1 0 6.8M17 14h.5a4.5 4.5 0 0 1 4.5 4.5V20" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    trash: <><path d="M4 7h16M10 11v6M14 11v6M5.5 7l1 13h11l1-13M9 7V4h6v3" /></>,
    alert: <><path d="M12 3 2.8 19h18.4L12 3Z" /><path d="M12 9v4M12 16.5h.01" /></>,
    whatsapp: <><path d="M20.5 11.5a8.5 8.5 0 0 1-12.6 7.4L3 20l1.3-4.6A8.5 8.5 0 1 1 20.5 11.5Z" /><path d="M8.2 8.2c.3-.6.6-.6 1-.6h.4c.2 0 .4.1.5.4l.8 1.8c.1.2.1.4-.1.6l-.6.7c-.2.2-.2.4 0 .6a7 7 0 0 0 2.8 2.4c.3.1.5.1.6-.1l.8-1c.2-.2.4-.3.7-.2l1.7.8c.3.1.4.3.4.5 0 .5-.3 1.4-.8 1.8-.5.4-1.1.7-2 .6-1-.1-2.4-.6-4-2-1.3-1.1-2.2-2.5-2.5-3.5-.3-.9 0-1.8.3-2.3Z" /></>,
    instagram: <><rect x="3.5" y="3.5" width="17" height="17" rx="5" /><circle cx="12" cy="12" r="4" /><path d="M17.5 6.8h.01" /></>,
    shopee: <><path d="M5 8h14l-1 12H6L5 8ZM8 8a4 4 0 0 1 8 0" /><path d="M9 12h6M9 15h6" /></>,
    menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
  };

  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{paths[name]}</svg>;
}
