// COM-004: the old "Fuel Dispenses" and "Wallet Ledger" tabs moved to their
// own sections (/fills and /statement). The row shapes stay: the dashboard
// still reads the latest fills for its insights card.

export type FuelOrderRow = {
  id: string;
  createdAt: string;
  liters: number;
  productType: string;
  pricePerLiter: number;
  totalAmount: number;
  status: string;
  decisionNote?: string | null;
  station?: { name: string } | null;
  vehicle?: { plateNumber: string } | null;
  driver?: { fullName: string } | null;
};

export type WalletLedgerRow = {
  id: string;
  createdAt: string;
  type: string;
  amount: number;
  balanceAfter: number;
  description?: string | null;
  reference?: string | null;
};
