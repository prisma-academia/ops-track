"use client";

/* eslint-disable @typescript-eslint/no-explicit-any -- the API returns the saved Prisma row */
import { useState, type ReactNode } from "react";
import { Car, Users, Wallet, type LucideIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/ui/app-icon";
import { FormField, TextInput } from "@/components/form-field";
import { apiPost } from "@/lib/client/api";
import {
  EMPTY_DRIVER_FORM,
  EMPTY_VEHICLE_FORM,
  QUICK_DEPOSITS,
  depositError,
  driverPayload,
  grouped,
  vehiclePayload,
  type ProductType,
} from "./client-dashboard-model";

function ModalShell({
  title,
  icon,
  width,
  onClose,
  children,
}: {
  title: string;
  icon: LucideIcon;
  width: "max-w-sm" | "max-w-md";
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-background/80 backdrop-blur-xs flex items-center justify-center p-4">
      <div className={`bg-card border border-border rounded-2xl shadow-xl w-full ${width} p-5 space-y-4`}>
        <div className="flex items-center justify-between border-b border-border pb-3">
          <div className="flex items-center gap-2">
            <div className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <AppIcon icon={icon} size={16} strokeWidth={2} />
            </div>
            <h3 className="text-sm font-bold text-foreground">{title}</h3>
          </div>
          <button
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground size-7 flex items-center justify-center rounded-lg hover:bg-muted text-sm cursor-pointer"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function ModalActions({ onClose, pt, busy, busyLabel, label }: { onClose: () => void; pt: "pt-2" | "pt-3"; busy: boolean; busyLabel: string; label: string }) {
  return (
    <div className={`flex justify-end gap-2 ${pt} border-t border-border`}>
      <Button type="button" variant="outline" size="sm" onClick={onClose}>
        Cancel
      </Button>
      <Button type="submit" size="sm" disabled={busy} className="font-semibold shadow-xs">
        {busy ? busyLabel : label}
      </Button>
    </div>
  );
}

export function TopUpModal({ open, onClose, billingModel }: { open: boolean; onClose: () => void; billingModel: string }) {
  const [depositAmount, setDepositAmount] = useState("50000");
  const [funding, setFunding] = useState(false);
  const [fundError, setFundError] = useState<string | null>(null);
  if (!open) return null;

  const handleTopUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setFunding(true);
    setFundError(null);
    const invalid = depositError(depositAmount);
    if (invalid) {
      setFundError(invalid);
      setFunding(false);
      return;
    }
    const res = await apiPost<{ authorization_url: string }>("/api/client/wallet/fund", { amount: Number(depositAmount) });
    setFunding(false);
    if (res.error) {
      setFundError(res.error.message);
      return;
    }
    if (res.data?.authorization_url) window.location.href = res.data.authorization_url;
  };

  return (
    <ModalShell
      title={billingModel === "PREPAID" ? "Fund Prepaid Deposit" : "Settle Outstanding Debt"}
      icon={Wallet}
      width="max-w-sm"
      onClose={onClose}
    >
      <form onSubmit={handleTopUp} className="space-y-4 text-xs">
        <FormField label="Amount (₦)" htmlFor="depositAmount" description="Processed securely via Paystack" required>
          <TextInput
            id="depositAmount"
            type="number"
            min="100"
            step="500"
            value={depositAmount}
            onChange={(e) => setDepositAmount(e.target.value)}
            className="text-base font-mono font-bold"
            required
          />
        </FormField>

        <div className="flex flex-wrap gap-2">
          {QUICK_DEPOSITS.map((amt) => (
            <button
              key={amt}
              type="button"
              onClick={() => setDepositAmount(amt)}
              className={`px-2.5 py-1 text-xs font-mono rounded-lg border transition-colors cursor-pointer ${
                depositAmount === amt
                  ? "bg-primary text-primary-foreground border-primary"
                  : "bg-muted/50 border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              ₦{grouped(Number(amt))}
            </button>
          ))}
        </div>

        {fundError && <p className="text-destructive text-xs font-medium">{fundError}</p>}

        <div className="p-3 rounded-xl bg-muted/40 border border-border text-xs text-muted-foreground leading-relaxed">
          You will be redirected to the secure Paystack checkout to complete payment via Card, Bank Transfer, or USSD.
        </div>

        <ModalActions onClose={onClose} pt="pt-2" busy={funding} busyLabel="Connecting to Paystack…" label="Proceed to Paystack" />
      </form>
    </ModalShell>
  );
}

export function VehicleModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (vehicle: any) => void }) {
  const [form, setForm] = useState(EMPTY_VEHICLE_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const res = await apiPost<{ vehicle: any }>("/api/client/vehicles", vehiclePayload(form));
    setSubmitting(false);
    if (res.error) {
      setError(res.error.message);
      return;
    }
    if (res.data?.vehicle) {
      onSaved(res.data.vehicle);
      setForm(EMPTY_VEHICLE_FORM);
    }
  };

  return (
    <ModalShell title="Register Fleet Vehicle" icon={Car} width="max-w-md" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
        <FormField label="Plate Number" htmlFor="plateNumber" description="e.g. ABC-123XY" required>
          <TextInput
            id="plateNumber"
            value={form.plateNumber}
            onChange={(e) => setForm({ ...form, plateNumber: e.target.value })}
            placeholder="ABC-123XY"
            className="font-mono uppercase font-bold"
            required
          />
        </FormField>

        <FormField label="Vehicle Make / Model" htmlFor="makeModel" description="e.g. Toyota Hilux 2022">
          <TextInput
            id="makeModel"
            value={form.makeModel}
            onChange={(e) => setForm({ ...form, makeModel: e.target.value })}
            placeholder="e.g. Toyota Hilux 2.8 GD-6"
          />
        </FormField>

        <div className="grid grid-cols-2 gap-3">
          <FormField label="Fuel Product" htmlFor="fuelType" required>
            <select
              id="fuelType"
              value={form.fuelType}
              onChange={(e) => setForm({ ...form, fuelType: e.target.value as ProductType })}
              className="w-full h-9 rounded-md border border-input bg-background px-3 py-1 text-xs shadow-xs"
            >
              <option value="PMS">PMS (Petrol)</option>
              <option value="AGO">AGO (Diesel)</option>
              <option value="DPK">DPK (Kerosene)</option>
              <option value="LPG">LPG (Gas)</option>
            </select>
          </FormField>

          <FormField label="Tank Capacity (Liters)" htmlFor="tankCapacity" required>
            <TextInput
              id="tankCapacity"
              type="number"
              min="1"
              max="5000"
              value={String(form.tankCapacity)}
              onChange={(e) => setForm({ ...form, tankCapacity: Number(e.target.value) })}
              required
            />
          </FormField>
        </div>

        <FormField label="Daily Max Limit in Liters (Optional)" htmlFor="dailyLimitLiters" description="Leave blank for no limit">
          <TextInput
            id="dailyLimitLiters"
            type="number"
            min="1"
            placeholder="e.g. 100"
            value={form.dailyLimitLiters}
            onChange={(e) => setForm({ ...form, dailyLimitLiters: e.target.value })}
          />
        </FormField>

        {error && <p className="text-destructive text-xs font-medium">{error}</p>}

        <ModalActions onClose={onClose} pt="pt-3" busy={submitting} busyLabel="Registering…" label="Register Vehicle" />
      </form>
    </ModalShell>
  );
}

export function DriverModal({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (driver: any) => void }) {
  const [form, setForm] = useState(EMPTY_DRIVER_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const res = await apiPost<{ driver: any }>("/api/client/drivers", driverPayload(form));
    setSubmitting(false);
    if (res.error) {
      setError(res.error.message);
      return;
    }
    if (res.data?.driver) {
      onSaved(res.data.driver);
      setForm(EMPTY_DRIVER_FORM);
    }
  };

  return (
    <ModalShell title="Register Authorized Driver" icon={Users} width="max-w-md" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5 text-xs">
        <FormField label="Full Name" htmlFor="driverName" description="Driver's legal name" required>
          <TextInput
            id="driverName"
            value={form.fullName}
            onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            placeholder="e.g. Ibrahim Musa"
            required
          />
        </FormField>

        <FormField label="Phone Number" htmlFor="driverPhone" description="For SMS notification & verification" required>
          <TextInput
            id="driverPhone"
            type="tel"
            value={form.phone}
            onChange={(e) => setForm({ ...form, phone: e.target.value })}
            placeholder="e.g. 08012345678"
            required
          />
        </FormField>

        <FormField label="Driver's License / Staff ID" htmlFor="licenseNumber" description="Optional identification number">
          <TextInput
            id="licenseNumber"
            value={form.licenseNumber}
            onChange={(e) => setForm({ ...form, licenseNumber: e.target.value })}
            placeholder="e.g. DL-98234-A"
          />
        </FormField>

        {error && <p className="text-destructive text-xs font-medium">{error}</p>}

        <ModalActions onClose={onClose} pt="pt-3" busy={submitting} busyLabel="Registering…" label="Register Driver" />
      </form>
    </ModalShell>
  );
}
