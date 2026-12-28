import { guideMetadata, PublicGuide } from '@/components/home/PublicGuide';

export function generateMetadata() {
  return guideMetadata('privacy');
}

export default function PrivacyPage() {
  return <PublicGuide kind="privacy" />;
}
