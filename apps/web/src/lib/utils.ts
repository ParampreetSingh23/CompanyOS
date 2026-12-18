import { clsx, type ClassValue } from 'clsx';
import { format, formatDistanceToNowStrict, isThisYear, isToday, isTomorrow, isYesterday } from 'date-fns';

export const cn = (...inputs: ClassValue[]) => clsx(inputs);

export const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');

/** Stable pastel fill for an avatar, from the design system's badge palette. */
const PASTELS = ['bg-badge-orange', 'bg-badge-pink', 'bg-badge-violet', 'bg-badge-emerald'] as const;
export function pastelFor(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PASTELS[h % PASTELS.length]!;
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v >= 10 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

type DateInput = string | number | Date;
export const formatTime = (d: DateInput) => format(new Date(d), 'p');
export const formatDate = (d: DateInput) => format(new Date(d), isThisYear(new Date(d)) ? 'MMM d' : 'MMM d, yyyy');
export const formatDateTime = (d: DateInput) => `${formatDay(d)}, ${formatTime(d)}`;
export const timeAgo = (d: DateInput) => formatDistanceToNowStrict(new Date(d), { addSuffix: true });
/** "Today", "Tomorrow", "Yesterday" or a short date. */
export function formatDay(d: DateInput) {
  const date = new Date(d);
  return isToday(date) ? 'Today' : isTomorrow(date) ? 'Tomorrow' : isYesterday(date) ? 'Yesterday' : format(date, isThisYear(date) ? 'EEE, MMM d' : 'MMM d, yyyy');
}
/** Value for <input type="datetime-local"> in the viewer's timezone, and back to ISO. */
export const toLocalInput = (d: DateInput) => format(new Date(d), "yyyy-MM-dd'T'HH:mm");
export const fromLocalInput = (v: string) => new Date(v).toISOString();

export type FileKind = 'pdf' | 'doc' | 'sheet' | 'slides' | 'image' | 'video' | 'audio' | 'text' | 'other';
export function fileKind(mimeType: string, name = ''): FileKind {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (mimeType === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  if (['doc', 'docx'].includes(ext) || mimeType.includes('wordprocessing')) return 'doc';
  if (['xls', 'xlsx', 'csv'].includes(ext) || mimeType.includes('spreadsheet') || mimeType === 'text/csv') return 'sheet';
  if (['ppt', 'pptx'].includes(ext) || mimeType.includes('presentation')) return 'slides';
  if (mimeType.startsWith('text/') || ['txt', 'md', 'json', 'log'].includes(ext)) return 'text';
  return 'other';
}
/** File types the browser can show in place (the API serves anything else as a download). */
export const isPreviewable = (mimeType: string, name = '') => ['pdf', 'image', 'video', 'audio', 'text'].includes(fileKind(mimeType, name)) || mimeType === 'text/csv';

/** Shrinks an image file to a small square JPEG data URL (used for avatars). */
export async function toAvatarDataUrl(file: File, size = 96): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const side = Math.min(bitmap.width, bitmap.height);
  canvas.getContext('2d')!.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.82);
}
