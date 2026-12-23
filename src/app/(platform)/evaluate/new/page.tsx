import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { RfqWizard } from "@/components/forms/rfq-wizard";
import { Button } from "@/components/ui/button";

export default async function NewEvaluationPage({
  searchParams,
}: {
  searchParams: Promise<{ productId?: string }>;
}) {
  const sp = await searchParams;
  const initialProductId = sp?.productId || undefined;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            Evaluate an export order
          </h1>
          <p className="text-xs text-slate-500">
            Enter buyer request details (RFQ), manufacturing cost, factory timing, shipping, and payment terms.
          </p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href="/rfqs">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to RFQs
          </Link>
        </Button>
      </div>
      <RfqWizard initialProductId={initialProductId} />
    </div>
  );
}
