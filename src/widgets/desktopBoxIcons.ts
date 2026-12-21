import {
  AppWindow,
  Archive,
  Briefcase,
  File,
  FileText,
  Folder,
  Image,
  type LucideIcon,
  Star,
  Tag,
} from 'lucide-react';

import type { VirtualBoxIconKey } from '@/types/desktopOrganizer';

const BOX_ICON_MAP: Record<VirtualBoxIconKey, LucideIcon> = {
  apps: AppWindow,
  docs: FileText,
  media: Image,
  archives: Archive,
  folders: Folder,
  other: File,
  star: Star,
  briefcase: Briefcase,
  tag: Tag,
};

export function resolveDesktopBoxIcon(iconKey: VirtualBoxIconKey | undefined): LucideIcon {
  if (!iconKey) {
    return Folder;
  }
  return BOX_ICON_MAP[iconKey] ?? Folder;
}
