import axios from 'axios';
import crypto from 'crypto';
import { IUser } from '../models/User';

export interface IBank {
  code: string;
  name: string;
  slug: string;
}

export interface IResolvedAccount {
  account_number: string;
  account_name: string;
  bank_code: string;
}

export interface ITransferParams {
  amountKobo: number;
  bankCode: string;
  accountNumber: string;
  accountName: string;
  reason?: string;
  reference?: string;
}

export interface ITransferResult {
  transferCode: string;
  status: string;
  reference: string;
}

export class FlutterwaveService {
  private secretKey: string | undefined;
  private publicKey: string | undefined;
  private baseUrl: string;

  constructor() {
    this.secretKey = process.env.FLUTTERWAVE_SECRET_KEY;
    this.publicKey = process.env.FLUTTERWAVE_PUBLIC_KEY;
    this.baseUrl = 'https://api.flutterwave.com/v3';
  }

  get headers() {
    return {
      Authorization: `Bearer ${this.secretKey}`,
      'Content-Type': 'application/json',
    };
  }

  async getBankList(): Promise<IBank[]> {
    try {
      if (!this.secretKey || this.secretKey.includes('mock')) {
        return this.getFallbackBanks();
      }

      const response = await axios.get(`${this.baseUrl}/banks/NG`, { headers: this.headers });
      if (response.data && response.data.data) {
        return response.data.data.map((b: any) => ({
          code: b.code,
          name: b.name,
          slug: b.code,
        }));
      }
      return this.getFallbackBanks();
    } catch (err: any) {
      console.warn('[FlutterwaveService] getBankList fallback:', err.response?.data || err.message);
      return this.getFallbackBanks();
    }
  }

  getFallbackBanks(): IBank[] {
    return [
      { code: '044', name: 'Access Bank', slug: 'access-bank' },
      { code: '023', name: 'Citibank', slug: 'citibank' },
      { code: '050', name: 'Ecobank Nigeria', slug: 'ecobank' },
      { code: '070', name: 'Fidelity Bank', slug: 'fidelity-bank' },
      { code: '011', name: 'First Bank of Nigeria', slug: 'first-bank' },
      { code: '214', name: 'First City Monument Bank (FCMB)', slug: 'fcmb' },
      { code: '058', name: 'Guaranty Trust Bank (GTBank)', slug: 'gtbank' },
      { code: '030', name: 'Heritage Bank', slug: 'heritage-bank' },
      { code: '301', name: 'Jaiz Bank', slug: 'jaiz-bank' },
      { code: '082', name: 'Keystone Bank', slug: 'keystone-bank' },
      { code: '50211', name: 'Kuda Bank', slug: 'kuda-bank' },
      { code: '50515', name: 'Moniepoint Microfinance Bank', slug: 'moniepoint' },
      { code: '999992', name: 'OPay Digital Services', slug: 'opay' },
      { code: '50378', name: 'PalmPay', slug: 'palmpay' },
      { code: '101', name: 'Providus Bank', slug: 'providus-bank' },
      { code: '076', name: 'Polaris Bank', slug: 'polaris-bank' },
      { code: '221', name: 'Stanbic IBTC Bank', slug: 'stanbic-ibtc' },
      { code: '068', name: 'Standard Chartered Bank', slug: 'standard-chartered' },
      { code: '232', name: 'Sterling Bank', slug: 'sterling-bank' },
      { code: '100', name: 'Suntrust Bank', slug: 'suntrust-bank' },
      { code: '032', name: 'Union Bank of Nigeria', slug: 'union-bank' },
      { code: '033', name: 'United Bank for Africa (UBA)', slug: 'uba' },
      { code: '215', name: 'Unity Bank', slug: 'unity-bank' },
      { code: '035', name: 'Wema Bank (ALAT)', slug: 'wema-bank' },
      { code: '057', name: 'Zenith Bank', slug: 'zenith-bank' },
    ];
  }

  async resolveAccount(accountNumber: string, bankCode: string): Promise<IResolvedAccount> {
    if (!accountNumber || accountNumber.length !== 10) {
      throw new Error('Account number must be exactly 10 digits');
    }

    try {
      const response = await axios.post(
        `${this.baseUrl}/accounts/resolve`,
        {
          account_number: accountNumber,
          account_bank: bankCode,
        },
        { headers: this.headers }
      );

      if (response.data && response.data.status === 'success') {
        return {
          account_number: response.data.data.account_number,
          account_name: response.data.data.account_name,
          bank_code: bankCode,
        };
      }
      throw new Error(response.data?.message || 'Unable to resolve account');
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || 'Could not verify account with bank';
      throw new Error(msg);
    }
  }

  async createVirtualAccount(user: IUser): Promise<{ accountNumber: string; bankName: string; flwRef: string }> {
    try {
      const names = (user.fullName || 'Host User').trim().split(' ');
      const firstname = names[0] || 'Sprinkl';
      const lastname = names.slice(1).join(' ') || 'Host';

      const response = await axios.post(
        `${this.baseUrl}/virtual-account-numbers`,
        {
          email: user.email,
          is_permanent: true,
          tx_ref: `VA_${user._id}_${Date.now()}`,
          phonenumber: user.phone || '08000000000',
          firstname,
          lastname,
          narration: `${user.fullName} Sprinkl Wallet`,
        },
        { headers: this.headers }
      );

      if (response.data && response.data.status === 'success') {
        const d = response.data.data;
        return {
          accountNumber: d.account_number,
          bankName: d.bank_name,
          flwRef: d.flw_ref,
        };
      }

      // Flutterwave responded but status was not 'success'
      throw new Error(response.data?.message || 'Flutterwave virtual account creation returned unexpected status');
    } catch (err: any) {
      const msg = err.response?.data?.message || err.response?.data || err.message;
      console.warn('[FlutterwaveService] Virtual account creation failed:', msg);

      // In production, surface the real error so the user sees a proper message
      if (process.env.NODE_ENV === 'production') {
        throw new Error(
          'Could not create your dedicated bank account. Please try again later.'
        );
      }

      // Dev/test fallback — fake account for local sandbox testing only
      return {
        accountNumber: '99' + Math.floor(10000000 + Math.random() * 90000000),
        bankName: 'Wema Bank (Sprinkl DVA — DEV MOCK)',
        flwRef: 'FLW_VA_' + user._id,
      };
    }
  }

  async initiateTransfer(params: ITransferParams): Promise<ITransferResult> {
    const amountNaira = Number((params.amountKobo / 100).toFixed(2));

    try {
      const response = await axios.post(
        `${this.baseUrl}/transfers`,
        {
          account_bank: params.bankCode,
          account_number: params.accountNumber,
          amount: amountNaira,
          narration: params.reason || 'Sprinkl Giveaway Payout',
          currency: 'NGN',
          reference: (params.reference || `TRF_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100),
          debit_currency: 'NGN',
        },
        { headers: this.headers }
      );

      if (response.data && response.data.status === 'success') {
        return {
          transferCode: String(response.data.data.id),
          status: response.data.data.status,
          reference: response.data.data.reference,
        };
      }

      throw new Error(response.data?.message || 'Transfer failed');
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || 'Flutterwave transfer request failed';
      console.error('[Flutterwave Transfer API Error]:', msg);

      // In non-production / dev, return a sandbox stub so you can test the full payout flow locally
      // without a live Flutterwave key. This NEVER runs in production.
      if (process.env.NODE_ENV !== 'production') {
        console.warn('[Flutterwave Fallback] DEV SANDBOX: returning simulated transfer reference.');
        return {
          transferCode: `FLW_TRF_${Date.now()}`,
          status: 'NEW',
          reference: `FLW_PAY_${Date.now()}`,
        };
      }

      // In production, always surface the real error so payoutWorker can mark the claim FAILED.
      throw new Error(msg);
    }
  }

  async sendAirtimePayout(params: IAirtimeParams): Promise<IAirtimeResult> {
    const cleanRef = (params.reference || `AIR_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
    try {
      const hasLiveKey = this.secretKey && !this.secretKey.includes('mock') && this.secretKey.startsWith('FLW');
      if (!hasLiveKey) {
        console.log(`[Flutterwave Airtime Sandbox] Simulated recharge of ₦${params.amountNaira} to ${params.phoneNumber} (${params.network || 'VTU'})`);
        return {
          status: 'success',
          reference: cleanRef,
          message: `Airtime of ₦${params.amountNaira} delivered to ${params.phoneNumber}`,
          network: params.network,
          phoneNumber: params.phoneNumber,
          raw: { simulated: true },
        };
      }

      // Live Flutterwave Bills API for Airtime
      console.log(`[Flutterwave Airtime Dispatch] Sending ₦${params.amountNaira} to ${params.phoneNumber} (Ref: ${cleanRef})...`);
      const response = await axios.post(
        `${this.baseUrl}/bills`,
        {
          country: 'NG',
          customer: params.phoneNumber,
          amount: params.amountNaira,
          recurrence: 'ONCE',
          type: 'AIRTIME',
          reference: cleanRef,
        },
        { headers: this.headers }
      );

      if (response.data && (response.data.status === 'success' || response.data.status === 'pending')) {
        console.log(`[Flutterwave Airtime Success] Recharged ${params.phoneNumber} successfully!`, response.data.data);
        return {
          status: response.data.status,
          reference: response.data.data?.reference || cleanRef,
          message: response.data.message || 'Airtime recharge successful',
          network: params.network,
          phoneNumber: params.phoneNumber,
          raw: response.data,
        };
      }

      throw new Error(response.data?.message || 'Airtime recharge failed');
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || 'Flutterwave airtime dispatch failed';
      console.error('[Flutterwave Airtime Error]:', msg);

      // Only fallback to mock if no real Flutterwave key is set
      const hasLiveKey = this.secretKey && !this.secretKey.includes('mock') && this.secretKey.startsWith('FLW');
      if (!hasLiveKey) {
        return {
          status: 'success',
          reference: cleanRef,
          message: `Airtime of ₦${params.amountNaira} delivered to ${params.phoneNumber} (Dev Sandbox)`,
          network: params.network,
          phoneNumber: params.phoneNumber,
          raw: { fallback: true },
        };
      }

      throw new Error(msg);
    }
  }

  /**
   * Encrypts a card charge payload with 3DES-ECB using FLUTTERWAVE_ENCRYPTION_KEY
   * as required by Flutterwave v3 Direct Card Charge API (/v3/charges?type=card).
   */
  encryptCardPayload(payload: Record<string, any>): string {
    const encryptionKey = process.env.FLUTTERWAVE_ENCRYPTION_KEY?.trim();
    if (!encryptionKey || encryptionKey.length !== 24) {
      throw new Error(
        'FLUTTERWAVE_ENCRYPTION_KEY must be a valid 24-character key configured in server .env.'
      );
    }
    const text = JSON.stringify(payload);
    const cipher = crypto.createCipheriv('des-ede3', Buffer.from(encryptionKey, 'utf8'), null);
    let encrypted = cipher.update(text, 'utf8', 'base64');
    encrypted += cipher.final('base64');
    return encrypted;
  }

  /**
   * Initiates or authorizes a Direct Card Charge via POST /v3/charges?type=card
   */
  async chargeCard(payload: Record<string, any>): Promise<any> {
    if (!this.secretKey) {
      throw new Error('FLUTTERWAVE_SECRET_KEY is not configured.');
    }
    const client = this.encryptCardPayload(payload);
    try {
      const response = await axios.post(
        `${this.baseUrl}/charges?type=card`,
        { client },
        {
          headers: {
            ...this.headers,
            accept: 'application/json',
          },
          timeout: 30000,
        }
      );
      return response.data;
    } catch (err: any) {
      const msg =
        err.response?.data?.message ||
        err.response?.data?.data?.processor_response ||
        err.message ||
        'Card charge request failed';
      throw new Error(msg);
    }
  }

  /**
   * Validates an OTP-based card charge via POST /v3/validate-charge
   */
  async validateCardCharge(flwRef: string, otp: string): Promise<any> {
    if (!this.secretKey) {
      throw new Error('FLUTTERWAVE_SECRET_KEY is not configured.');
    }
    try {
      const response = await axios.post(
        `${this.baseUrl}/validate-charge`,
        {
          otp: otp.trim(),
          flw_ref: flwRef.trim(),
          type: 'card',
        },
        {
          headers: {
            ...this.headers,
            accept: 'application/json',
          },
          timeout: 30000,
        }
      );
      return response.data;
    } catch (err: any) {
      const msg =
        err.response?.data?.message ||
        err.response?.data?.data?.processor_response ||
        err.message ||
        'OTP validation failed';
      throw new Error(msg);
    }
  }

  /**
   * Verifies a Flutterwave transaction by numeric ID or tx_ref
   */
  async verifyTransaction(params: { transactionId?: string | number; txRef?: string }): Promise<any> {
    if (!this.secretKey) {
      throw new Error('FLUTTERWAVE_SECRET_KEY is not configured.');
    }
    try {
      const url = params.transactionId
        ? `${this.baseUrl}/transactions/${encodeURIComponent(String(params.transactionId))}/verify`
        : `${this.baseUrl}/transactions/verify_by_reference?tx_ref=${encodeURIComponent(
            String(params.txRef || '')
          )}`;
      const response = await axios.get(url, {
        headers: this.headers,
        timeout: 20000,
      });
      return response.data;
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || 'Transaction verification failed';
      throw new Error(msg);
    }
  }
}

export interface IAirtimeParams {
  phoneNumber: string;
  amountNaira: number;
  network?: string;
  reference?: string;
}

export interface IAirtimeResult {
  status: string;
  reference: string;
  message?: string;
  network?: string;
  phoneNumber?: string;
  raw?: any;
}

export default new FlutterwaveService();
