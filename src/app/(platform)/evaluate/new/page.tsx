import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { RfqWizard } from "@/components/forms/rfq-wizard";
import { Button } from "@/components/ui/button";

export default function NewEvaluationPage() {
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            New Pre-Order RFQ Evaluation
          </h1>
          <p className="text-xs text-slate-500">
            Capture buyer enquiry inputs across cost, production, freight, and payment terms.
          </p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href="/rfqs">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to RFQs
          </Link>
        </Button>
      </div>
      <RfqWizard />
    </div>
  );
}
