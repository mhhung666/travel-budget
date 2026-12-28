import { guideMetadata, PublicGuide } from '@/components/home/PublicGuide';

export function generateMetadata() {
  return guideMetadata('terms');
}

export default function UsagePage() {
  return <PublicGuide kind="terms" />;
}
