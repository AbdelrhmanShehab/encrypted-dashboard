"use client";
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePathname } from 'next/navigation';
import { getEgyptianHelp } from '../utils/egyptianHelp';

// Tap/click and keyboard support; the popup stays outside clipped tables/forms.
export default function InfoTip({ label, children, helpKey }) {
  const pathname = usePathname();
  const help = getEgyptianHelp(helpKey || label, pathname || "");
  const [position, setPosition] = useState(null);
  const trigger = useRef(null);
  const popup = useRef(null);
  const id = useId();
  useEffect(() => {
    if (!position) return;
    const closeOutside = event => { if (!trigger.current?.contains(event.target) && !popup.current?.contains(event.target)) setPosition(null); };
    const closeEscape = event => { if (event.key === 'Escape') { setPosition(null); trigger.current?.focus(); } };
    const close = event => { if (event?.type === 'scroll' && popup.current?.contains(event.target)) return; setPosition(null); };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeEscape);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => { document.removeEventListener('pointerdown', closeOutside); document.removeEventListener('keydown', closeEscape); window.removeEventListener('resize', close); window.removeEventListener('scroll', close, true); };
  }, [position]);
  const toggle = event => {
    event.preventDefault(); event.stopPropagation();
    if (position) { setPosition(null); return; }
    const rect = trigger.current.getBoundingClientRect();
    setPosition({ left: Math.max(12, Math.min(rect.left, window.innerWidth - 284)), top: Math.max(12, Math.min(rect.bottom + 8, window.innerHeight - 332)) });
  };
  if (!help && !children) return null;
  return <span className="ml-1 inline-flex align-middle normal-case tracking-normal"><button ref={trigger} type="button" aria-label={`Help: ${label}`} aria-expanded={!!position} aria-controls={position ? id : undefined} aria-describedby={position ? id : undefined} onClick={toggle} className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-500 hover:bg-indigo-50 hover:text-indigo-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 dark:text-slate-400"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="10" cy="10" r="8" /><path d="M10 9v5" /><circle cx="10" cy="6" r=".8" fill="currentColor" stroke="none" /></svg></button>{position && createPortal(<div ref={popup} id={id} role="note" dir="rtl" lang="ar-EG" style={{ position: 'fixed', left: position.left, top: position.top, width: '260px', maxWidth: 'calc(100vw - 24px)', maxHeight: 'min(320px, calc(100dvh - 24px))', overflowY: 'auto', zIndex: 1000 }} className="rounded-xl border border-slate-200 bg-white p-4 text-right text-sm font-normal leading-relaxed text-slate-700 shadow-xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"><div className="mb-1 flex items-center justify-between gap-3"><strong className="text-slate-900 dark:text-white">{help?.title || label}</strong><button type="button" aria-label="قفل المعلومة" onClick={() => { setPosition(null); trigger.current?.focus(); }} className="rounded px-2 py-1 text-xs underline">تمام</button></div>{help?.body || children}</div>, document.body)}</span>;
}
