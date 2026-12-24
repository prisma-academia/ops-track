"use client";

import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { apiGet, apiPost, newIdempotencyKey } from "@/lib/client/api";
import { Card } from "@/components/shell";
import { WaitingFills } from "./waiting-fills";
import { QrScanButton } from "./qr-scan";
import { DocumentActions } from "@/components/documents/document-actions";
import { carriesDriverProof, enqueueOutbox, isOfflineError, outboxSupported } from "@/lib/client/outbox";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { FormField, TextInput } from "@/components/form-field";
import {
  Building2,
  Car,
  Fuel,
  Search,
  CheckCircle2,
  AlertTriangle,
  Users,
  ShieldCheck,
  CreditCard,
  MapPin,
  ArrowRight,
  Printer,
  Check,
  ChevronsUpDown,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";

interface StationOption {
  id: string;
  name: string;
  code: string;
  location: string | null;
  state: string | null;
  prices: Array<{ productType: string; price: number }>;
}

export function ClientDispenseTerminal({ stations, canVoid = false, userId = null }: { stations: StationOption[]; canVoid?: boolean; userId?: string | null }) {
  const router = useRouter();
  const [selectedStationId, setSelectedStationId] = useState<string>(stations[0]?.id || "");
  const [stationOpen, setStationOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [matches, setMatches] = useState<any[]>([]);
  const [selectedMatch, setSelectedMatch] = useState<any | null>(null);

  // Dispense Form State
  const [selectedDriverId, setSelectedDriverId] = useState<string>("");
  const [liters, setLiters] = useState<string>("");
  const [pricePerLiter, setPricePerLiter] = useState<string>("");
  const [odometerReading, setOdometerReading] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  // COM-002: the driver's PIN (4–5 digits) or the 6-digit code from their QR.
  const [driverProof, setDriverProof] = useState<string>("");
  const [pendingNotice, setPendingNotice] = useState<string | null>(null);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // UX-012: a sale that could not reach the server can be queued on this device and replayed with the same key.
  const [queueable, setQueueable] = useState<{ body: unknown; key: string; label: string } | null>(null);
  const [successReceipt, setSuccessReceipt] = useState<any | null>(null);
  // UX-006 / ARCH-007: one key per sale, kept while the outcome is unknown
  // (network error, timeout, 5xx) so a retry can never record the sale twice.
  const pendingSubmission = useRef<{ key: string; fingerprint: string } | null>(null);

  const activeStation = stations.find((s) => s.id === selectedStationId);

  // Auto-fill price when match is selected
  useEffect(() => {
    if (selectedMatch && activeStation) {
      const fuelType = selectedMatch.vehicle.fuelType;
      const priceObj = activeStation.prices.find((p) => p.productType === fuelType);
      // SEC-008: no hard-coded fallback; the server rejects dispensing
      // when the station has no configured price for this product.
      setPricePerLiter(priceObj ? String(priceObj.price) : "");
      if (!priceObj) {
        setError(`No selling price is set for ${fuelType} at this station. Set it in Price Control first.`);
      }

      if (selectedMatch.client.drivers?.length > 0) {
        setSelectedDriverId(selectedMatch.client.drivers[0].id);
      }
    }
  }, [selectedMatch, activeStation]);

  // Handle Lookup
  const handleSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!query.trim() || !selectedStationId) return;

    setIsSearching(true);
    setError(null);
    setSelectedMatch(null);

    const res = await apiGet<{ matches: any[] }>(
      `/api/tenant/clients/dispense/lookup?stationId=${selectedStationId}&query=${encodeURIComponent(query)}`
    );
    setIsSearching(false);

    if (res.error) {
      setError(res.error.message);
      return;
    }

    setMatches(res.data?.matches || []);
    if ((res.data?.matches || []).length === 1) {
      setSelectedMatch(res.data!.matches[0]);
    }
  };

  // Calculations
  const numLiters = Number(liters) || 0;
  const numPrice = Number(pricePerLiter) || 0;
  const totalAmount = Number((numLiters * numPrice).toFixed(2));

  // Max volume validation check
  const tankCapacity = selectedMatch?.vehicle?.tankCapacity || 0;
  const isOverCapacity = numLiters > tankCapacity && tankCapacity > 0;

  // Solvency check
  const availableHeadroom = selectedMatch?.client?.availableHeadroom || 0;
  const isInsufficientFunds = totalAmount > availableHeadroom;

  // Handle Dispense Submission
  const handleExecuteDispense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMatch || !selectedDriverId) {
      setError("Please select a valid driver.");
      return;
    }

    if (numLiters <= 0) {
      setError("Liters dispensed must be greater than zero.");
      return;
    }

    if (isOverCapacity) {
      setError(`Cannot dispense ${numLiters}L: exceeds vehicle tank capacity of ${tankCapacity}L.`);
      return;
    }

    if (isInsufficientFunds) {
      setError(`Insufficient client funds/credit limit: Required ₦${totalAmount.toLocaleString()}, Available ₦${availableHeadroom.toLocaleString()}`);
      return;
    }

    setIsSubmitting(true);
    setError(null);

    const payload = {
      stationId: selectedStationId,
      clientId: selectedMatch.client.id,
      vehicleId: selectedMatch.vehicle.id,
      driverId: selectedDriverId,
      productType: selectedMatch.vehicle.fuelType,
      liters: numLiters,
      pricePerLiter: numPrice,
      ...(/^\d{6}$/.test(driverProof) ? { driverCode: driverProof } : /^\d{4,5}$/.test(driverProof) ? { driverPin: driverProof } : {}),
      odometerReading: odometerReading ? Number(odometerReading) : null,
      notes: notes || null,
    };

    const fingerprint = JSON.stringify(payload);
    if (pendingSubmission.current?.fingerprint !== fingerprint) {
      pendingSubmission.current = { key: newIdempotencyKey(), fingerprint };
    }
    const res = await apiPost<{ order: any; status?: string; message?: string; billingModel: string; newBalance: number }>(
      "/api/tenant/clients/dispense",
      payload,
      { idempotencyKey: pendingSubmission.current.key, retries: 2, timeoutMs: 20_000 }
    );
    setIsSubmitting(false);

    if (res.error) {
      const outcomeUnknown = !res.error.status || res.error.status >= 500;
      if (!outcomeUnknown) pendingSubmission.current = null;
      // Q3 (UX-012): only fills that need no driver PIN or code may wait on this device;
      // a code would be stored on the phone until sent and may expire first.
      const driver = (selectedMatch.client.drivers as Array<{ id: string; needsProof?: boolean }> | undefined)?.find((d) => d.id === selectedDriverId);
      const needsCode = !!driver?.needsProof || carriesDriverProof(payload);
      if (outcomeUnknown && isOfflineError(res.error) && needsCode) {
        setQueueable(null);
        setError(`${res.error.message} This driver's fill needs their PIN or code, so it can't be queued offline. Wait for signal and press Dispense again.`);
        return;
      }
      setQueueable(
        outcomeUnknown && isOfflineError(res.error) && outboxSupported()
          ?{ body: payload, key: pendingSubmission.current!.key, label: `${numLiters} L ${selectedMatch.vehicle.fuelType} for ${selectedMatch.vehicle.plateNumber}${activeStation ? ` at ${activeStation.name}` : ""}` }
          : null
      );
      setError(
        outcomeUnknown
          ? `${res.error.message} Pressing Dispense again is safe: the sale will not be recorded twice.`
          : res.error.message
      );
      return;
    }
    pendingSubmission.current = null;
    setQueueable(null);
    setDriverProof("");

    // COM-002: over the client's approval rule, nothing is pumped yet.
    if (res.data?.status === "PENDING_APPROVAL") {
      setPendingNotice(`${numLiters} L for ${selectedMatch.vehicle.plateNumber} is waiting for ${selectedMatch.client.companyName ?? "the client"} to approve. Don't pump yet: it appears under "Waiting fills" below once approved.`);
      setSelectedMatch(null);
      setMatches([]);
      setQuery("");
      setLiters("");
      return;
    }
    setPendingNotice(null);

    // Set Receipt
    setSuccessReceipt({
      order: res.data?.order,
      billingModel: res.data?.billingModel,
      newBalance: res.data?.newBalance,
      clientName: selectedMatch.client.companyName,
      plateNumber: selectedMatch.vehicle.plateNumber,
      stationName: activeStation?.name,
      totalAmount,
      liters: numLiters,
      productType: selectedMatch.vehicle.fuelType,
      timestamp: new Date().toLocaleString(),
    });

    // Reset Form
    setSelectedMatch(null);
    setMatches([]);
    setQuery("");
    setLiters("");
    setOdometerReading("");
    setNotes("");
  };

  return (
    <div className="space-y-6">
      {/* 1. Branch Selector Card */}
      <Card className="p-4 bg-muted/20 border-border">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <MapPin className="size-4 text-primary shrink-0" />
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Operating Station Branch
              </div>
              <div className="text-sm font-bold text-foreground">
                {activeStation ? `${activeStation.name} (${activeStation.code})` : "Select Station"}
              </div>
            </div>
          </div>

          <div className="sm:w-72">
            <Popover open={stationOpen} onOpenChange={setStationOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  role="combobox"
                  aria-expanded={stationOpen}
                  className="w-full justify-between h-9 text-xs font-normal bg-background"
                >
                  <span className="truncate">
                    {activeStation
                      ? `${activeStation.name} (${activeStation.code})`
                      : "Select Station..."}
                  </span>
                  <ChevronsUpDown className="ml-2 size-3.5 shrink-0 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[300px] p-0" align="end">
                <Command>
                  <CommandInput placeholder="Search station by name or code..." className="h-8 text-xs" />
                  <CommandList>
                    <CommandEmpty>No station found.</CommandEmpty>
                    <CommandGroup>
                      {stations.map((s) => (
                        <CommandItem
                          key={s.id}
                          value={`${s.name} ${s.code} ${s.location || ""} ${s.state || ""}`}
                          onSelect={() => {
                            setSelectedStationId(s.id);
                            setSelectedMatch(null);
                            setMatches([]);
                            setStationOpen(false);
                          }}
                          className="text-xs flex items-center justify-between cursor-pointer"
                        >
                          <div className="flex flex-col min-w-0 pr-2">
                            <span className="font-medium truncate">{s.name}</span>
                            <span className="text-xs text-muted-foreground truncate">
                              Code: {s.code}{s.state ? ` • ${s.state}` : ""}
                            </span>
                          </div>
                          <Check
                            className={cn(
                              "size-3.5 shrink-0",
                              selectedStationId === s.id ? "opacity-100" : "opacity-0"
                            )}
                          />
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>
        </div>
      </Card>

      {/* 2. Vehicle / Driver Lookup Bar */}
      <Card className="p-5 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Vehicle & Driver Verification</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Type the vehicle plate number (e.g. ABC-123) to verify corporate authorization at this station.
          </p>
        </div>

        <form onSubmit={handleSearch} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="size-4 absolute left-3 top-2.5 text-muted-foreground" />
            <input
              type="text"
              placeholder="Enter Vehicle Plate Number (e.g. ABC-123)"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full h-10 pl-9 pr-3 rounded-lg border border-input bg-background text-sm font-mono uppercase tracking-wider focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>
          <Button type="submit" disabled={isSearching || !query.trim()} className="h-10">
            {isSearching ? "Verifying…" : "Look Up"}
          </Button>
        </form>

        {/* Search Results list if multiple */}
        {matches.length > 1 && !selectedMatch && (
          <div className="space-y-2 pt-2 border-t">
            <div className="text-xs font-semibold text-muted-foreground">Select Matching Fleet Vehicle:</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {matches.map((m) => (
                <div
                  key={m.vehicle.id}
                  onClick={() => setSelectedMatch(m)}
                  className="p-3 rounded-lg border border-border hover:border-primary cursor-pointer transition-all bg-card flex justify-between items-center"
                >
                  <div>
                    <div className="font-mono font-bold text-sm text-foreground">{m.vehicle.plateNumber}</div>
                    <div className="text-xs text-muted-foreground">{m.client.companyName}</div>
                  </div>
                  <Badge variant="outline" className="text-xs font-mono">
                    {m.vehicle.fuelType}
                  </Badge>
                </div>
              ))}
            </div>
          </div>
        )}

        {matches.length === 0 && !isSearching && query.trim() !== "" && (
          <div className="p-4 rounded-lg bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
            <AlertTriangle className="size-4 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">No authorized vehicle found</div>
              <div>
                Either this vehicle is not registered, or its parent client organization is not permitted to lift fuel at this station branch.
              </div>
            </div>
          </div>
        )}
      </Card>

      {/* 3. Verified Authorization & Dispense Card */}
      {selectedMatch && (
        <Card className="p-6 space-y-6 border-primary/40 shadow-md">
          {/* Verified Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-border">
            <div className="flex items-center gap-3">
              <div className="size-10 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-600">
                <ShieldCheck className="size-6" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-base text-foreground font-mono">{selectedMatch.vehicle.plateNumber}</h3>
                  <Badge variant="outline" className="text-xs font-mono font-bold text-primary">
                    {selectedMatch.vehicle.fuelType}
                  </Badge>
                </div>
                <div className="text-xs text-muted-foreground flex items-center gap-1.5 mt-0.5">
                  <Building2 className="size-3 text-muted-foreground" />
                  {selectedMatch.client.companyName}
                </div>
              </div>
            </div>

            <div className="text-right">
              <Badge
                variant={selectedMatch.client.billingModel === "PREPAID" ? "default" : "secondary"}
                className={
                  selectedMatch.client.billingModel === "PREPAID"
                    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20"
                    : "bg-indigo-500/10 text-indigo-700 dark:text-indigo-400 border-indigo-500/20"
                }
              >
                {selectedMatch.client.billingModel}
              </Badge>
              <div className="text-xs font-mono font-bold text-foreground mt-1">
                Headroom: ₦{selectedMatch.client.availableHeadroom.toLocaleString(undefined, { minimumFractionDigits: 2 })}
              </div>
            </div>
          </div>

          {/* Vehicle Specs Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 rounded-lg bg-muted/30 border text-xs">
            <div>
              <span className="text-muted-foreground block text-xs uppercase">Make / Model</span>
              <span className="font-medium">{selectedMatch.vehicle.makeModel || "Not specified"}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-xs uppercase">Tank Max Capacity</span>
              <span className="font-mono font-bold text-foreground">{tankCapacity} Liters</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-xs uppercase">Daily Limit</span>
              <span className="font-mono">{selectedMatch.vehicle.dailyLimitLiters ? `${selectedMatch.vehicle.dailyLimitLiters} L` : "Unlimited"}</span>
            </div>
            <div>
              <span className="text-muted-foreground block text-xs uppercase">Branch Authorization</span>
              <span className="text-emerald-600 font-semibold flex items-center gap-1">
                <CheckCircle2 className="size-3" /> Validated
              </span>
            </div>
          </div>

          {/* Dispense Form */}
          <form onSubmit={handleExecuteDispense} className="space-y-4 text-xs">
            {/* Driver Selector */}
            <FormField label="Assigned Driver" htmlFor="driverSelect" required>
              {selectedMatch.client.drivers?.length === 0 ? (
                <p className="text-rose-600 text-xs">No active drivers registered under this client. Register a driver in the client profile first.</p>
              ) : (
                <select
                  id="driverSelect"
                  value={selectedDriverId}
                  onChange={(e) => setSelectedDriverId(e.target.value)}
                  className="w-full h-10 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm"
                  required
                >
                  {selectedMatch.client.drivers.map((d: any) => (
                    <option key={d.id} value={d.id}>
                      {d.fullName} ({d.phone}) {d.licenseNumber ? `• Lic: ${d.licenseNumber}` : ""}
                    </option>
                  ))}
                </select>
              )}
            </FormField>

            <FormField label="Driver PIN or code" htmlFor="driverProof" description="The driver's 4–5 digit PIN, or scan the QR on their phone (or type its 6-digit code). Needed when the client has set one up.">
              <div className="flex gap-2">
                <TextInput
                  id="driverProof"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={6}
                  value={driverProof}
                  onChange={(e) => setDriverProof(e.target.value.replace(/\D/g, ""))}
                  className="text-base font-mono tracking-widest"
                />
                <QrScanButton onCode={setDriverProof} />
              </div>
            </FormField>

            {/* Liters & Unit Price */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField
                label="Liters Dispensed"
                htmlFor="liters"
                description={`Max tank capacity: ${tankCapacity}L`}
                required
              >
                <TextInput
                  id="liters"
                  type="number"
                  step="0.1"
                  min="0.5"
                  max={tankCapacity}
                  placeholder="e.g. 50"
                  value={liters}
                  onChange={(e) => setLiters(e.target.value)}
                  className="text-base font-mono font-bold"
                  required
                />
              </FormField>

              <FormField
                label="Pump Price per Liter (₦)"
                htmlFor="pricePerLiter"
                description="Set in Price Control; the server charges this price"
                required
              >
                <TextInput
                  id="pricePerLiter"
                  type="number"
                  value={pricePerLiter}
                  readOnly
                  aria-readonly="true"
                  className="text-base font-mono bg-muted"
                  required
                />
              </FormField>
            </div>

            {/* Odometer & Notes */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Odometer Reading (KM, Optional)" htmlFor="odometer">
                <TextInput
                  id="odometer"
                  type="number"
                  placeholder="e.g. 124500"
                  value={odometerReading}
                  onChange={(e) => setOdometerReading(e.target.value)}
                />
              </FormField>

              <FormField label="Manager Operational Notes (Optional)" htmlFor="dispenseNotes">
                <TextInput
                  id="dispenseNotes"
                  placeholder="Pump number / Nozzle / Attendant on pump"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </FormField>
            </div>

            {/* Live Financial Calculation Box */}
            <div className="p-4 rounded-xl border border-primary/20 bg-primary/5 flex items-center justify-between">
              <div>
                <span className="text-xs uppercase font-semibold text-muted-foreground">Total Sale Amount</span>
                <div className="text-2xl font-bold font-mono text-primary">
                  ₦{totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </div>
              </div>
              <div className="text-right text-xs">
                <span className="text-muted-foreground block">
                  {selectedMatch.client.billingModel === "PREPAID" ? "Deducted from Deposit" : "Charged to Account Debt"}
                </span>
                <span className="font-semibold text-foreground">
                  Remaining Headroom: ₦{Math.max(0, availableHeadroom - totalAmount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            {isOverCapacity && (
              <p className="text-rose-600 text-xs font-semibold bg-rose-50 dark:bg-rose-950/30 p-2.5 rounded-lg border border-rose-200">
                Warning: Requested {numLiters}L exceeds the maximum vehicle tank capacity of {tankCapacity}L.
              </p>
            )}

            {isInsufficientFunds && (
              <p className="text-rose-600 text-xs font-semibold bg-rose-50 dark:bg-rose-950/30 p-2.5 rounded-lg border border-rose-200">
                Insufficient client funds. Available headroom is ₦{availableHeadroom.toLocaleString()}, but order requires ₦{totalAmount.toLocaleString()}.
              </p>
            )}

            {error && (
              <p className="text-rose-600 text-xs font-semibold bg-rose-50 dark:bg-rose-950/30 p-2.5 rounded-lg border border-rose-200">
                {error}
              </p>
            )}
            {error && queueable ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-xs">
                <span>No connection? Queue this sale on this device. It sends itself when the network is back, and can never be recorded twice.</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await enqueueOutbox({ url: "/api/tenant/clients/dispense", body: queueable.body, idempotencyKey: queueable.key, label: queueable.label });
                    pendingSubmission.current = null;
                    setQueueable(null);
                    setError(null);
                    setPendingNotice(`Queued: ${queueable.label}. It will be sent when the connection is back (see the bar at the bottom of the screen).`);
                    setSelectedMatch(null);
                    setLiters("");
                    setDriverProof("");
                  }}
                >
                  Queue for later
                </Button>
              </div>
            ) : null}

            <div className="flex justify-end gap-3 pt-2">
              <Button type="button" variant="outline" onClick={() => setSelectedMatch(null)}>
                Clear
              </Button>
              <Button
                type="submit"
                disabled={isSubmitting || isOverCapacity || isInsufficientFunds || numLiters <= 0}
                className="gap-2"
              >
                {isSubmitting ? "Authorizing Dispense…" : "Authorize & Sign Off Dispense"}
                <ArrowRight className="size-4" />
              </Button>
            </div>
          </form>
        </Card>
      )}

      {pendingNotice ? (
        <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">{pendingNotice}</p>
      ) : null}
      <WaitingFills stationId={selectedStationId} canVoid={canVoid} userId={userId} />

      {/* 4. SUCCESS RECEIPT MODAL */}
      {successReceipt && (
        <div className="fixed inset-0 z-50 bg-background/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-5">
            <div className="text-center space-y-1">
              <div className="size-12 rounded-full bg-emerald-500/10 text-emerald-600 mx-auto flex items-center justify-center mb-2">
                <CheckCircle2 className="size-7" />
              </div>
              <h3 className="text-lg font-bold text-foreground">Fuel Dispense Authorized</h3>
              <p className="text-xs text-muted-foreground">Transaction recorded to corporate account ledger</p>
            </div>

            <div className="p-4 rounded-xl bg-muted/30 border border-border space-y-2 text-xs">
              <div className="flex justify-between border-b pb-2">
                <span className="text-muted-foreground">Client Organization</span>
                <span className="font-semibold text-foreground">{successReceipt.clientName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Vehicle Plate</span>
                <span className="font-mono font-bold text-foreground">{successReceipt.plateNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Volume & Product</span>
                <span className="font-mono font-bold text-foreground">
                  {successReceipt.liters} Liters {successReceipt.productType}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Station Branch</span>
                <span className="font-medium text-foreground">{successReceipt.stationName}</span>
              </div>
              <div className="flex justify-between border-t pt-2">
                <span className="text-muted-foreground">Total Sale Value</span>
                <span className="font-mono font-bold text-primary text-sm">
                  ₦{successReceipt.totalAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex justify-between text-muted-foreground text-xs">
                <span>Updated Client Balance</span>
                <span className="font-mono font-semibold text-foreground">
                  ₦{Number(successReceipt.newBalance).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {/* UX-010: the receipt as a server PDF (QR verification) with a share link for the driver or client. */}
              {successReceipt.order?.id ? (
                <DocumentActions kind="receipt" id={successReceipt.order.id} label="Receipt PDF" />
              ) : (
                <Button
                  variant="outline"
                  className="flex-1 gap-1.5"
                  onClick={() => window.print()}
                >
                  <Printer className="size-4" />
                  Print Receipt
                </Button>
              )}
              <Button
                className="flex-1"
                onClick={() => setSuccessReceipt(null)}
              >
                Done
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
