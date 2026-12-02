import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

export const isSupabaseConfigured = Boolean(
  supabaseUrl && 
  supabaseAnonKey && 
  supabaseUrl.startsWith('https://') &&
  !supabaseUrl.includes('your-supabase-url')
);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;

export interface TrialLessonSubmission {
  name: string;
  email: string;
  phone: string;
  preferred_date?: string;
  notes?: string;
}

export interface RegistrationSubmission {
  full_name: string;
  gender: string;
  email: string;
  phone: string;
  birth_date: string;
  birth_place: string;
  address: string;
  postal_city: string;
  package_choice: string;
  notes?: string;
}

export interface ContactSubmission {
  name: string;
  email: string;
  phone: string;
  message: string;
}

import { addLead, triggerEmailNotification, type Lead } from './adminStore';

export function isBotSpam(name: string, trialPreferredDate?: string, honeypot?: string): boolean {
  // 1. Hidden honeypot was filled
  if (honeypot && honeypot.trim().length > 0) return true;

  // 2. Automated scanner probe date (e.g. 1970-05-31) ONLY for trial lesson preferred date!
  // Note: NEVER check birth_date here because student birth years (e.g. 2005) are in the past!
  if (trialPreferredDate && (trialPreferredDate.startsWith('1970') || trialPreferredDate.startsWith('197') || new Date(trialPreferredDate).getFullYear() < 2024)) {
    return true;
  }

  // 3. Gibberish bot name with no spaces and high random mixed-case entropy
  const trimmed = (name || '').trim();
  if (!trimmed.includes(' ') && trimmed.length >= 14 && /[A-Z]/.test(trimmed) && /[a-z]/.test(trimmed)) {
    return true;
  }

  return false;
}

async function persistAndNotify(
  leadData: Omit<Lead, 'id' | 'createdAt' | 'status'>,
  table: string,
  row: Record<string, unknown>,
  localStorageKey: string
): Promise<{ success: boolean; mode: string }> {
  const newLead = addLead(leadData, true);

  const emailPromise = triggerEmailNotification(newLead);
  const supabasePromise = (async () => {
    if (!isSupabaseConfigured || !supabase) return { ok: false, reason: 'not_configured' };
    const { error } = await supabase.from(table).insert([row]);
    if (error) throw error;
    return { ok: true };
  })();

  const [emailSettled, supabaseSettled] = await Promise.allSettled([emailPromise, supabasePromise]);

  const emailOk = emailSettled.status === 'fulfilled' && emailSettled.value.success;
  const supabaseOk = supabaseSettled.status === 'fulfilled' && supabaseSettled.value.ok;

  if (!supabaseOk) {
    if (supabaseSettled.status === 'rejected') {
      console.warn(`[Supabase Fallback] ${table} insert failed:`, supabaseSettled.reason);
    }
    const existing = JSON.parse(localStorage.getItem(localStorageKey) || '[]');
    existing.push({ ...row, created_at: new Date().toISOString() });
    localStorage.setItem(localStorageKey, JSON.stringify(existing));
  }

  if (!emailOk && !supabaseOk) {
    throw new Error('Zowel e-mailverzending als database-opslag is mislukt.');
  }

  return {
    success: true,
    mode: supabaseOk ? 'supabase' : 'email_and_local',
  };
}

export async function submitTrialLesson(data: TrialLessonSubmission & { honeypot?: string }) {
  if (isBotSpam(data.name, data.preferred_date, data.honeypot)) {
    console.warn('[Anti-Spam] Dropped automated bot trial lesson submission:', data.name);
    return { success: true, mode: 'filtered' };
  }

  return persistAndNotify(
    {
      type: 'trial_lesson',
      name: data.name,
      email: data.email,
      phone: data.phone,
      preferredDate: data.preferred_date,
      notes: data.notes,
    },
    'trial_lessons',
    {
      name: data.name,
      email: data.email,
      phone: data.phone,
      preferred_date: data.preferred_date,
      notes: data.notes,
    },
    'teez_trial_lessons'
  );
}

export async function submitRegistration(data: RegistrationSubmission & { honeypot?: string }) {
  // Pass undefined for trialPreferredDate so birth dates are never rejected!
  if (isBotSpam(data.full_name, undefined, data.honeypot)) {
    console.warn('[Anti-Spam] Dropped automated bot registration submission:', data.full_name);
    return { success: true, mode: 'filtered' };
  }

  return persistAndNotify(
    {
      type: 'registration',
      name: data.full_name,
      email: data.email,
      phone: data.phone,
      gender: data.gender,
      birthDate: data.birth_date,
      birthPlace: data.birth_place,
      address: data.address,
      postalCity: data.postal_city,
      packageChoice: data.package_choice,
      notes: data.notes,
    },
    'registrations',
    {
      full_name: data.full_name,
      gender: data.gender,
      email: data.email,
      phone: data.phone,
      birth_date: data.birth_date,
      birth_place: data.birth_place,
      address: data.address,
      postal_city: data.postal_city,
      package_choice: data.package_choice,
      notes: data.notes,
    },
    'teez_registrations'
  );
}

export async function submitContact(data: ContactSubmission & { honeypot?: string }) {
  if (isBotSpam(data.name, undefined, data.honeypot)) {
    console.warn('[Anti-Spam] Dropped automated bot contact submission:', data.name);
    return { success: true, mode: 'filtered' };
  }

  const isCallback = data.message.includes('Terugbelverzoek');
  return persistAndNotify(
    {
      type: isCallback ? 'callback' : 'contact',
      name: data.name,
      email: data.email,
      phone: data.phone,
      message: data.message,
    },
    'contact_messages',
    {
      name: data.name,
      email: data.email,
      phone: data.phone,
      message: data.message,
    },
    'teez_contact_messages'
  );
}

