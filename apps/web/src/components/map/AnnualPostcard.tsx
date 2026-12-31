'use client';

import { useEffect, useState, useRef, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { Share2, Download, Loader2, Play, Pause, ChevronLeft, ChevronRight } from 'lucide-react';
import { postcardSvg, souvenirMap } from '@travel-budget/companion/postcard';
import type { PublicFootprints } from '@/lib/publicFootprints';
import { Button } from '@/components/ui/button';
import { downloadPng, sharePng } from '@/lib/sharePng';
import { useToast } from '@/hooks/use-toast';
import { regionPreview, atlasPosterSvg } from './regionPreview';

type Props = { source: PublicFootprints; year: number | null };
const svgImage = (svg: string) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

export function LinkPreview({ source, year }: Props) {
  const t = useTranslations('map.share');
  const { points } = useMemo(() => regionPreview(source, year), [source, year]);
  const graphic = useMemo(
    () =>
      points.length
        ? svgImage(
            `<svg xmlns="http://www.w3.org/2000/svg" width="860" height="340" viewBox="0 0 860 340">${souvenirMap(points, 860, 340)}</svg>`
          )
        : null,
    [points]
  );
  return (
    <>
      <p className="text-sm font-semibold">{t('preview', { count: points.length })}</p>
      {/* eslint-disable-next-line @next/next/no-img-element -- Inline offline geometry, no image service. */}
      {graphic && <img className="w-full rounded-xl" src={graphic} alt={t('regionalMap')} />}
    </>
  );
}

export default function AnnualPostcard({ source, year, through }: Props & { through: string }) {
  const t = useTranslations('map.share');
  const allYears = useTranslations('map')('allYears');
  const { toast } = useToast();
  const years = useMemo(
    () => source.years.filter((y) => y <= Number(through.slice(0, 4))).sort((a, b) => a - b),
    [source, through]
  );
  const [index, setIndex] = useState(() =>
    year === null ? -1 : years.includes(year) ? years.indexOf(year) : years.length - 1
  );
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  const image = useRef<HTMLImageElement>(null);
  const active = index < 0 ? null : years[index];
  useEffect(() => {
    if (!playing || index >= years.length - 1) return;
    const id = setTimeout(() => {
      setIndex(index + 1);
      if (index + 1 >= years.length - 1) setPlaying(false);
    }, 2200);
    return () => clearTimeout(id);
  }, [index, playing, years.length]);
  const card = useMemo(() => {
    const preview = regionPreview(source, active);
    if (!preview.trips || !preview.points.length) return null;
    const trips = t('cardTrips', { count: preview.trips });
    const regions = t('cardRegions', { count: preview.points.length });
    const title = t('cardTitle');
    const src = svgImage(
      active === null
        ? atlasPosterSvg(preview.points, { title, trips, regions, period: allYears })
        : postcardSvg({ ...preview, year: active }, { title, trips, regions })
    );
    return { src, label: [title, active ?? allYears, trips, regions].join(' · ') };
  }, [active, source, allYears, t]);
  const save = async (share: boolean) => {
    const node = image.current;
    if (!node || !card || saving) return;
    setPlaying(false);
    setSaving(true);
    try {
      await node.decode();
      const canvas = document.createElement('canvas');
      canvas.width = node.naturalWidth;
      canvas.height = node.naturalHeight;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('No canvas');
      context.drawImage(node, 0, 0);
      const url = canvas.toDataURL('image/png');
      const name = 'travel-budget-' + (active ?? 'all-years') + '.png';
      if (share) await sharePng(url, name, t('postcard'));
      else downloadPng(url, name);
    } catch (err) {
      if ((err as Error).name !== 'AbortError')
        toast({ variant: 'destructive', description: t('imageError') });
    } finally {
      setSaving(false);
    }
  };
  if (!card) return <p className="py-4 text-center text-sm text-muted-foreground">{t('empty')}</p>;
  const show = (i: number) => {
    setPlaying(false);
    setIndex(i);
  };
  return (
    <div className="grid min-w-0 gap-3">
      {years.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label={index === 0 ? allYears : t('earlier')}
              disabled={saving || index < 0}
              onClick={() => show(index - 1)}
            >
              <ChevronLeft />
            </Button>
            <select
              className="h-11 rounded-lg bg-muted px-2 text-sm font-medium"
              aria-label={t('cardYear')}
              disabled={saving}
              value={index}
              onChange={(e) => show(Number(e.target.value))}
            >
              <option value={-1}>{allYears}</option>
              {years.map((y, i) => (
                <option value={i} key={y}>
                  {y}
                </option>
              ))}
            </select>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('later')}
              disabled={saving || index >= years.length - 1}
              onClick={() => show(index + 1)}
            >
              <ChevronRight />
            </Button>
          </div>
          {years.length > 1 && (
            <Button
              size="sm"
              variant="ghost"
              className="h-11 gap-1.5 text-primary"
              disabled={saving}
              onClick={() => {
                if (!playing && (index < 0 || index === years.length - 1)) setIndex(0);
                setPlaying(!playing);
              }}
            >
              {playing ? <Pause /> : <Play />}
              {t(playing ? 'pause' : 'play')}
            </Button>
          )}
        </div>
      )}
      {/* eslint-disable-next-line @next/next/no-img-element -- The same generated SVG goes to the local export canvas. */}
      <img
        alt={card.label}
        ref={image}
        src={card.src}
        className="mx-auto w-full max-w-[min(370px,43dvh)] rounded-lg border shadow-sm"
        width="1200"
        height="1400"
      />
      <div className="flex gap-2">
        <Button onClick={() => save(false)} className="h-11 flex-1 gap-2" disabled={saving}>
          {saving ? <Loader2 className="animate-spin" /> : <Download />}
          {t('save')}
        </Button>
        {typeof navigator.canShare === 'function' && (
          <Button
            className="size-11"
            disabled={saving}
            variant="outline"
            size="icon"
            aria-label={t('sendImage')}
            title={t('sendImage')}
            onClick={() => save(true)}
          >
            <Share2 />
          </Button>
        )}
      </div>
    </div>
  );
}
