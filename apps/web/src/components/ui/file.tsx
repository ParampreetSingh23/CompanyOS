'use client';

import { useQuery } from '@tanstack/react-query';
import { File, FileAudio, FileImage, FileSpreadsheet, FileText, FileVideo, Presentation } from 'lucide-react';
import { apiBlob } from '@/lib/api';
import { useObjectUrl } from '@/lib/hooks';
import { cn, fileKind, isPreviewable, type FileKind } from '@/lib/utils';
import { EmptyState, ErrorState, LoadingBlock } from './display';

const icons: Record<FileKind, React.ComponentType<{ className?: string }>> = {
  pdf: FileText, doc: FileText, text: FileText, sheet: FileSpreadsheet, slides: Presentation, image: FileImage, video: FileVideo, audio: FileAudio, other: File,
};
const labels: Record<FileKind, string> = { pdf: 'PDF', doc: 'Document', text: 'Text', sheet: 'Spreadsheet', slides: 'Presentation', image: 'Image', video: 'Video', audio: 'Audio', other: 'File' };
export const fileKindLabel = (mimeType: string, name?: string) => labels[fileKind(mimeType, name)];

export function FileIcon({ mimeType, name, className }: { mimeType: string; name?: string; className?: string }) {
  const Icon = icons[fileKind(mimeType, name)];
  return <span className={cn('inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-card text-muted', className)}><Icon className="size-[18px]" /></span>;
}

/**
 * In-place preview of a protected file. `path` is an API path that streams the file
 * (e.g. `/documents/:id/content`). Images, video, audio, PDF and text render; other formats explain
 * that they must be downloaded.
 */
export function FilePreview({ path, mimeType, name, className }: { path: string; mimeType: string; name: string; className?: string }) {
  const kind = fileKind(mimeType, name);
  const previewable = isPreviewable(mimeType, name);
  const isText = kind === 'text' || kind === 'sheet';
  const media = useObjectUrl(previewable && !isText ? path : null, mimeType);
  const text = useQuery({
    queryKey: ['file-text', path],
    queryFn: async () => (await (await apiBlob(path)).text()).slice(0, 200_000),
    enabled: previewable && isText,
  });

  if (!previewable) return <EmptyState className={className} icon={<File />} title="No preview for this file type" description={`${labels[kind]} files can be downloaded and opened on your device.`} />;
  if (media.loading || (isText && text.isPending)) return <LoadingBlock className={className} />;
  if (media.error || text.error) return <ErrorState className={className} error={media.error ?? text.error} />;
  if (isText) return <pre className={cn('scroll-quiet text-code overflow-auto whitespace-pre-wrap rounded-lg bg-surface-soft p-4 text-ink', className)}>{text.data}</pre>;
  if (kind === 'image') return <div className={cn('flex items-center justify-center rounded-lg bg-surface-soft p-2', className)}>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={media.url!} alt={name} className="max-h-full max-w-full rounded-md object-contain" /></div>;
  if (kind === 'video') return <video src={media.url!} controls className={cn('w-full rounded-lg bg-surface-dark', className)} />;
  if (kind === 'audio') return <audio src={media.url!} controls className={cn('w-full', className)} />;
  return <iframe src={media.url!} title={name} className={cn('w-full rounded-lg border border-hairline', className)} />;
}
