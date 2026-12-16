import { Film, Image as ImageIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getMediaFromIndexedDb } from '../lib/mediaDb.ts';
import type { ChatAttachment } from '../types/triage.ts';

interface MediaAttachmentViewProps {
  attachment: ChatAttachment;
  compact?: boolean;
}

export function MediaAttachmentView({ attachment, compact = false }: MediaAttachmentViewProps) {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(attachment.dataUrl ?? null);
  const [loading, setLoading] = useState<boolean>(!attachment.dataUrl);

  useEffect(() => {
    let active = true;
    if (attachment.dataUrl) {
      setResolvedUrl(attachment.dataUrl);
      setLoading(false);
      return;
    }

    setLoading(true);
    void getMediaFromIndexedDb(attachment.mediaId).then((url) => {
      if (!active) return;
      setResolvedUrl(url);
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [attachment.mediaId, attachment.dataUrl]);

  if (loading) {
    return (
      <div className="mb-2 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-[11px] text-slate-600">
        {attachment.kind === 'video' ? (
          <Film className="h-4 w-4 shrink-0" aria-hidden="true" />
        ) : (
          <ImageIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
        )}
        <span>טוען קובץ מדיה ({attachment.name})...</span>
      </div>
    );
  }

  if (!resolvedUrl) {
    return (
      <div className="mb-2 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-[11px] text-slate-600">
        {attachment.kind === 'video' ? (
          <Film className="h-4 w-4 shrink-0" aria-hidden="true" />
        ) : (
          <ImageIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
        )}
        <span>קובץ מדיה ({attachment.name}) אינו זמין בדפדפן זה</span>
      </div>
    );
  }

  const maxH = compact ? 'max-h-40' : 'max-h-64';

  if (attachment.kind === 'video') {
    return (
      <div className="mb-2 overflow-hidden rounded-xl border border-slate-200 bg-slate-950">
        <video
          src={resolvedUrl}
          controls
          playsInline
          preload="metadata"
          className={`${maxH} w-full object-contain`}
        />
        <div className="flex items-center justify-between bg-slate-900 px-2.5 py-1 text-[10px] text-slate-200">
          <span className="truncate">{attachment.name}</span>
          {typeof attachment.durationSec === 'number' && (
            <span className="font-mono-tabular shrink-0">
              {attachment.durationSec.toFixed(1)} שנ׳
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mb-2 overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
      <img
        src={resolvedUrl}
        alt={attachment.name || 'תמונה שצורפה לפנייה'}
        referrerPolicy="no-referrer"
        className={`${maxH} w-full object-cover`}
      />
    </div>
  );
}
