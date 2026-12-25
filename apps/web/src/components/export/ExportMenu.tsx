'use client';

import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, type ButtonProps } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { downloadFile } from '@/lib/download';
import { cn } from '@/lib/utils';
import type { ExportFile, ExportFormat } from '@/lib/exporters';

type ExportMenuProps = (
  | {
      onSelectFormat: (format: ExportFormat | 'pdf') => void;
      build?: never;
      fileBaseName?: never;
    }
  | {
      onSelectFormat?: never;
      /** 依使用者選的格式產生檔案內容（呼叫端注入在地化標籤） */
      build: (format: ExportFormat) => ExportFile;
      /** 檔名前綴（不含副檔名），例如 `${tripName}-itinerary` */
      fileBaseName: string;
    }
) & {
  /** 提供的格式，預設三種皆有 */
  formats?: ExportFormat[];
  disabled?: boolean;
  describedBy?: string;
  scopeLabel?: string;
  variant?: ButtonProps['variant'];
  size?: ButtonProps['size'];
  align?: 'start' | 'center' | 'end';
  className?: string;
  /** 套用在文字標籤上的 class（例如手機版隱藏文字：`hidden sm:inline`） */
  labelClassName?: string;
};

const DEFAULT_FORMATS: ExportFormat[] = ['markdown', 'csv', 'json'];

export default function ExportMenu({
  build,
  fileBaseName,
  formats = DEFAULT_FORMATS,
  disabled = false,
  describedBy,
  scopeLabel,
  onSelectFormat,
  variant = 'outline',
  size = 'sm',
  align = 'end',
  className,
  labelClassName,
}: ExportMenuProps) {
  const t = useTranslations('export');

  const handleExport = (format: ExportFormat) => {
    if (onSelectFormat) onSelectFormat(format);
    else downloadFile(fileBaseName, build(format));
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={variant}
          size={size}
          disabled={disabled}
          aria-describedby={describedBy}
          // 手機版常以 labelClassName 隱藏文字，名稱由 aria-label 保底
          aria-label={t('label')}
          className={cn('gap-2', className)}
        >
          <Download className="h-4 w-4" aria-hidden />
          <span className={labelClassName}>{t('label')}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align}>
        {scopeLabel && <DropdownMenuLabel>{scopeLabel}</DropdownMenuLabel>}
        {onSelectFormat && (
          <DropdownMenuItem onClick={() => onSelectFormat('pdf')}>PDF</DropdownMenuItem>
        )}
        {formats.map((format) => (
          <DropdownMenuItem key={format} onClick={() => handleExport(format)}>
            {t(format)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
