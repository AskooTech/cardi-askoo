import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './styles.css';

export const metadata: Metadata = {
  title: 'Cardi · Ruang kerja bisnis',
  description: 'Kelola kehadiran tim dan percakapan pelanggan dari Cardi.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="id"><body>{children}</body></html>;
}
