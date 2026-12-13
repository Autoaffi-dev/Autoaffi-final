import Image from "next/image";
import Link from "next/link";

export default function BrandMark({ className }: { className?: string }) {
  return (
    <Link href="/" className={className}>
      <Image src="/media/autoaffi-mark.webp" alt="" width={42} height={42} />
      Autoaffi
    </Link>
  );
}
