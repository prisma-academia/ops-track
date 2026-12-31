"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import { cn } from "@/lib/utils";
import { ArrowLeft, Building2, CreditCard, MapPin, Save, ShieldCheck, type LucideIcon } from "lucide-react";

interface StationOption {
  id: string;
  name: string;
  code: string;
  location: string | null;
  state: string | null;
}

const Schema = z.object({
  companyName: z.string().min(2, "Company/Organization name is required").max(200),
  email: z.string().email("Valid corporate email is required"),
  rcNumber: z.string().max(50).optional(),
  contactPerson: z.string().max(100).optional(),
  phone: z.string().max(40).optional(),
  address: z.string().max(300).optional(),
  billingModel: z.enum(["PREPAID", "POSTPAID"]),
  creditLimit: z.coerce.number().min(0).default(0),
  billingCycleDays: z.coerce.number().min(1).max(365).default(30),
  approvalRequirement: z.enum(["MANAGER_ONLY", "CLIENT_ADMIN_ALWAYS"]).default("MANAGER_ONLY"),
  // A blank input means "no limit"; coercing "" would give 0 and fail validation.
  dailyMaxLiters: z.preprocess(
    (v) => (v === "" ? null : v),
    z.coerce.number().positive("Enter a volume above 0, or leave blank").nullable().optional()
  ),
});

type Values = z.infer<typeof Schema>;

const CARD_CLASS =
  "border-stone-200 dark:border-stone-800 bg-white/60 dark:bg-stone-950/60 backdrop-blur-xs";

const BILLING_OPTIONS = [
  {
    value: "PREPAID",
    title: "Prepaid Deposit Wallet",
    text: "Client tops up deposit via Paystack. Fuel is deducted at pump rate.",
  },
  {
    value: "POSTPAID",
    title: "Postpaid Credit (Debt)",
    text: "Client collects fuel on approved credit limit and settles periodically via Paystack.",
  },
] as const;

function SectionCard({
  icon: Icon,
  title,
  action,
  children,
}: {
  icon: LucideIcon;
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card className={CARD_CLASS}>
      <CardHeader className="flex items-center justify-between gap-3 pb-0">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold uppercase tracking-widest text-muted-foreground">
          <Icon className="size-4 text-primary" />
          {title}
        </CardTitle>
        {action}
      </CardHeader>
      <CardContent className="space-y-5">{children}</CardContent>
    </Card>
  );
}

function Field({
  label,
  htmlFor,
  description,
  error,
  required,
  className,
  children,
}: {
  label: string;
  htmlFor: string;
  description?: string;
  error?: string;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      <Label htmlFor={htmlFor} className={error ? "text-destructive" : ""}>
        {label}
        {required && "*"}
      </Label>
      {children}
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function CreateClientForm({ stations }: { stations: StationOption[] }) {
  const router = useRouter();
  const [selectedStationIds, setSelectedStationIds] = useState<string[]>(
    stations.map((s) => s.id) // Default: all stations selected
  );
  const [error, setError] = useState<string | null>(null);

  const { register, handleSubmit, watch, setValue, formState } = useForm<Values>({
    resolver: zodResolver(Schema) as any,
    defaultValues: {
      billingModel: "PREPAID",
      creditLimit: 0,
      billingCycleDays: 30,
      approvalRequirement: "MANAGER_ONLY",
    },
  });

  const billingModel = watch("billingModel");
  const approvalRequirement = watch("approvalRequirement");
  const { errors } = formState;

  const toggleStation = (id: string) => {
    setSelectedStationIds((prev) =>
      prev.includes(id) ? prev.filter((sId) => sId !== id) : [...prev, id]
    );
  };

  const toggleAllStations = () => {
    if (selectedStationIds.length === stations.length) {
      setSelectedStationIds([]);
    } else {
      setSelectedStationIds(stations.map((s) => s.id));
    }
  };

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    if (selectedStationIds.length === 0) {
      setError("Please select at least one station branch where this client can lift fuel.");
      return;
    }

    const payload = {
      ...values,
      allowedStationIds: selectedStationIds,
    };

    const res = await apiPost<{ client: { id: string } }>("/api/tenant/clients", payload);
    if (res.error) {
      setError(res.error.message);
      return;
    }

    if (res.data?.client?.id) {
      router.push(`/admin/station/clients/${res.data.client.id}`);
    } else {
      router.push("/admin/station/clients");
    }
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6 animate-in fade-in duration-500">
      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-9 w-9 rounded-full"
          aria-label="Back to clients"
          onClick={() => router.push("/admin/station/clients")}
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="text-xl font-bold uppercase tracking-widest text-foreground">
            Register Client
          </h1>
          <p className="text-xs text-muted-foreground">
            Add a corporate account that can lift fuel from your stations
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <SectionCard icon={Building2} title="Organization Profile">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Company / Agency Name" htmlFor="companyName" error={errors.companyName?.message} required className="sm:col-span-2">
                <Input id="companyName" placeholder="e.g. Dangote Logistics Ltd" aria-invalid={!!errors.companyName} {...register("companyName")} />
              </Field>
              <Field label="Corporate Email" htmlFor="email" error={errors.email?.message} required>
                <Input id="email" type="email" placeholder="admin@organization.com" aria-invalid={!!errors.email} {...register("email")} />
              </Field>
              <Field label="RC / Registration Number" htmlFor="rcNumber" error={errors.rcNumber?.message}>
                <Input id="rcNumber" placeholder="RC-1234567" {...register("rcNumber")} />
              </Field>
              <Field label="Primary Contact Person" htmlFor="contactPerson" error={errors.contactPerson?.message}>
                <Input id="contactPerson" placeholder="Full name of fleet manager" {...register("contactPerson")} />
              </Field>
              <Field label="Contact Phone" htmlFor="phone" error={errors.phone?.message}>
                <Input id="phone" type="tel" placeholder="+234 801 234 5678" {...register("phone")} />
              </Field>
              <Field label="Billing Address" htmlFor="address" error={errors.address?.message} className="sm:col-span-2">
                <Input id="address" placeholder="Headquarters or operating base" {...register("address")} />
              </Field>
            </div>
          </SectionCard>

          <SectionCard icon={CreditCard} title="Billing & Payment Terms">
            <RadioGroup
              value={billingModel}
              onValueChange={(v) => setValue("billingModel", v as Values["billingModel"])}
              aria-label="Account model"
              className="grid-cols-1 sm:grid-cols-2"
            >
              {BILLING_OPTIONS.map((option) => (
                <Label
                  key={option.value}
                  htmlFor={`billing-${option.value}`}
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors",
                    billingModel === option.value
                      ? "border-primary bg-primary/5"
                      : "border-border hover:border-primary/40"
                  )}
                >
                  <RadioGroupItem id={`billing-${option.value}`} value={option.value} />
                  <span className="space-y-1">
                    <span className="block text-sm font-semibold text-foreground">{option.title}</span>
                    <span className="block text-xs font-normal leading-snug text-muted-foreground">{option.text}</span>
                  </span>
                </Label>
              ))}
            </RadioGroup>

            {billingModel === "POSTPAID" && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Credit Limit (₦)" htmlFor="creditLimit" error={errors.creditLimit?.message} description="Dispensing is blocked once unpaid charges reach this.">
                  <Input id="creditLimit" type="number" step="1000" min="0" placeholder="5000000" {...register("creditLimit")} />
                </Field>
                <Field label="Billing Cycle (Days)" htmlFor="billingCycleDays" error={errors.billingCycleDays?.message} description="How often a statement is generated.">
                  <Input id="billingCycleDays" type="number" min="1" max="365" {...register("billingCycleDays")} />
                </Field>
              </div>
            )}
          </SectionCard>
        </div>

        <div className="space-y-6">
          <SectionCard
            icon={MapPin}
            title="Permitted Branches"
            action={
              stations.length > 0 && (
                <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={toggleAllStations}>
                  {selectedStationIds.length === stations.length ? "Deselect all" : "Select all"}
                </Button>
              )
            }
          >
            <p className="text-xs text-muted-foreground">
              Branches where this client&apos;s drivers can collect fuel.{" "}
              <span className="font-medium text-foreground">
                {selectedStationIds.length} of {stations.length} selected
              </span>
            </p>
            {stations.length === 0 ? (
              <p className="text-xs text-amber-600">No stations registered under this tenant yet.</p>
            ) : (
              <div className="grid max-h-72 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
                {stations.map((st) => {
                  const isSelected = selectedStationIds.includes(st.id);
                  return (
                    <Label
                      key={st.id}
                      htmlFor={`station-${st.id}`}
                      className={cn(
                        "flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors",
                        isSelected ? "border-primary bg-primary/5" : "border-border hover:border-primary/40"
                      )}
                    >
                      <Checkbox id={`station-${st.id}`} checked={isSelected} onCheckedChange={() => toggleStation(st.id)} />
                      <span className="min-w-0 space-y-1">
                        <span className="block truncate text-xs font-semibold text-foreground">{st.name}</span>
                        <span className="block truncate font-mono text-[10px] font-normal text-muted-foreground">
                          {st.code} {st.state ? `• ${st.state}` : ""}
                        </span>
                      </span>
                    </Label>
                  );
                })}
              </div>
            )}
          </SectionCard>

          <SectionCard icon={ShieldCheck} title="Authorization Policy">
            <Field label="Approval Mode" htmlFor="approvalRequirement" description="Whether the station manager signs off alone or the client admin must approve.">
              <Select
                value={approvalRequirement}
                onValueChange={(v) => setValue("approvalRequirement", v as Values["approvalRequirement"])}
              >
                <SelectTrigger id="approvalRequirement" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="MANAGER_ONLY">Station manager verification (Recommended)</SelectItem>
                  <SelectItem value="CLIENT_ADMIN_ALWAYS">Client admin real-time approval</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Daily Max Volume (Liters)" htmlFor="dailyMaxLiters" error={errors.dailyMaxLiters?.message} description="Optional. Total across all branches per day; blank means unlimited.">
              <Input id="dailyMaxLiters" type="number" step="10" min="0" placeholder="Unlimited" {...register("dailyMaxLiters")} />
            </Field>
          </SectionCard>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="flex items-center justify-end gap-3 pt-2">
        <Button
          type="button"
          variant="outline"
          className="h-10 rounded-full px-5"
          onClick={() => router.push("/admin/station/clients")}
          disabled={formState.isSubmitting}
        >
          Cancel
        </Button>
        <Button type="submit" className="h-10 gap-2 rounded-full px-5" disabled={formState.isSubmitting}>
          {formState.isSubmitting ? (
            <>
              <SpinnerEllipsis />
              <span>Registering...</span>
            </>
          ) : (
            <>
              <Save className="h-4 w-4" />
              <span>Register Client</span>
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
