import { FileArchive, FileAudio, FileText, FileVideo, Image, FileIcon, type LucideIcon } from 'lucide-react';

export interface FileStyle {
  Icon: LucideIcon;
  bg: string;
  fg: string;
  label: string;
}

const VIDEO_EXT = /\.(mp4|mov|mkv|webm|avi|m4v|3gp)$/i;
const IMAGE_EXT = /\.(jpe?g|png|gif|webp|heic|heif|svg|bmp|avif)$/i;
const AUDIO_EXT = /\.(mp3|wav|flac|m4a|ogg|aac|opus)$/i;
const DOC_EXT = /\.(pdf|docx?|xlsx?|pptx?|txt|md|csv|rtf|json)$/i;
const ARCHIVE_EXT = /\.(zip|rar|7z|tar|gz|bz2|xz)$/i;

/** Maps a file's MIME type or extension to a warm-palette icon badge. */
export function getFileStyle(name: string, mimeType = ''): FileStyle {
  if (mimeType.startsWith('video/') || VIDEO_EXT.test(name)) {
    return { Icon: FileVideo, bg: 'bg-[#df5334]', fg: 'text-white', label: 'Video' };
  }
  if (mimeType.startsWith('image/') || IMAGE_EXT.test(name)) {
    return { Icon: Image, bg: 'bg-[#e06ca3]', fg: 'text-white', label: 'Image' };
  }
  if (
    mimeType === 'application/pdf' ||
    mimeType.startsWith('text/') ||
    DOC_EXT.test(name)
  ) {
    return { Icon: FileText, bg: 'bg-[#1d9260]', fg: 'text-white', label: 'Document' };
  }
  if (mimeType.startsWith('audio/') || AUDIO_EXT.test(name)) {
    return { Icon: FileAudio, bg: 'bg-[#f2b602]', fg: 'text-[#1e1e1c]', label: 'Audio' };
  }
  if (ARCHIVE_EXT.test(name)) {
    return { Icon: FileArchive, bg: 'bg-[#2c2a26]', fg: 'text-[#fff8ec]', label: 'Archive' };
  }
  return { Icon: FileIcon, bg: 'bg-[#2c2a26]', fg: 'text-[#fff8ec]', label: 'File' };
}
