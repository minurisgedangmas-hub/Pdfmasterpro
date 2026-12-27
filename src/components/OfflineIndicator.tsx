import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 inline-flex items-center gap-2 rounded-lg bg-[#1A1715] border border-[#3E3832] px-3.5 py-2 text-[12px] font-medium text-[#FBF9F5] shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 text-[#D4A65A] shrink-0" />
      <span>Mode Offline · Semua alat PDF tetap berjalan lokal</span>
    </div>
  );
};
