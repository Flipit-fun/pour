import CoinDetail from "@/app/components/coin/CoinDetail";

export default async function CoinPage({
  params,
}: {
  params: Promise<{ address: string }>;
}) {
  const { address } = await params;
  return <CoinDetail address={address} />;
}
