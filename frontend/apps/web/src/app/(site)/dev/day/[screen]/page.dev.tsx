import Screen from '../_made-up/Screen';

export default async function Page({ params }: { params: Promise<{ screen: string }> }) {
  return <Screen id={(await params).screen} />;
}
