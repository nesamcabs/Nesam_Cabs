// The rider's wallet. The server keeps the balance and does every movement: it makes the Razorpay order for a top-up,
// counts it only after verifying the captured payment, and works out how much of a booking the wallet pays. The app sends
// the amount to add; it never sends a balance or the price of a ride.
import { callFunction, newId } from './callables';
import type { CheckoutSuccess, GatewayOrder } from './paymentService';

export interface WalletEntry {
  id: string;
  type: 'topup' | 'ride_payment' | 'refund';
  direction: 'credit' | 'debit';
  amount: number;
  balanceAfter: number;
  bookingId: string;
  bookingCode: string;
  /** ISO time. */
  at: string;
}

export interface Wallet {
  balance: number;
  /** Money can be added now: online payment is set up and switched on, and the wallet is not full. */
  canAdd: boolean;
  limits: { min: number; max: number; maxBalance: number };
  entries: WalletEntry[];
}

export interface TopupResult {
  verified: boolean;
  status: 'paid' | 'pending';
  balance?: number;
  message?: string;
}

export interface WalletRidePayment {
  paid: number;
  balanceDue: number;
  walletBalance: number;
}

export const getWallet = () => callFunction<Record<string, never>, Wallet>('getCustomerWallet', {});

export const createWalletTopup = (amount: number) => callFunction<{ amount: number }, GatewayOrder>('createCustomerWalletTopup', { amount });

export const verifyWalletTopup = (r: CheckoutSuccess) =>
  callFunction<Record<string, string>, TopupResult>('verifyCustomerWalletTopup', {
    razorpayOrderId: r.orderId,
    razorpayPaymentId: r.paymentId,
    razorpaySignature: r.signature,
  });

/** One request id per tap: a retry of the same tap is recognised by the server and never charged twice. */
export const newWalletRequestId = () => newId('wlt');

export const payFromWallet = (bookingId: string, requestId: string) =>
  callFunction<{ bookingId: string; requestId: string }, WalletRidePayment>('payBookingFromWallet', { bookingId, requestId });

/** How much a typed amount may be; the empty string when it is fine. The server checks the same limits again. */
export function topupAmountError(amount: number, w: Pick<Wallet, 'balance' | 'limits'>): 'range' | 'full' | '' {
  if (!Number.isInteger(amount) || amount < w.limits.min || amount > w.limits.max) return 'range';
  return w.balance + amount > w.limits.maxBalance ? 'full' : '';
}
