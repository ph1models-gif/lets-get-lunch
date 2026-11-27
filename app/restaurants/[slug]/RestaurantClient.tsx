'use client';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { supabase } from '../../../lib/supabase';
import AccountMenu from '../../components/AccountMenu';
import PasswordInput from '../../components/PasswordInput';
import FormError from '../../components/FormError';
import { validatePassword, PASSWORD_RULES } from '../../../lib/password';
import { PRICE_NOTE_SHORT, PRICE_NOTE_LONG } from '../../../lib/priceNote';

interface Restaurant {
  id: string;
  slug: string;
  name: string;
  neighborhood: string;
  address: string;
  cuisine: string;
  emoji: string;
  work_friendly: boolean;
  walk_in: boolean;
  wifi: boolean;
  rating: number;
  seats: number;
  hours: string;
  bio: string | null;
  photo_url: string | null;
  photo_urls: string[] | null;
  deals: { id: string; special: string; price: number; courses: number; days: string[]; is_exclusive?: boolean }[];
}



type ModalStep = 'book' | 'password' | 'signin' | 'success';

export default function RestaurantClient() {
  const { slug } = useParams();
  const [activePhoto, setActivePhoto] = useState<string | null>(null);
  const [r, setR] = useState<Restaurant | null>(null);
  const [loading, setLoading] = useState(true);

  // Modal
  const [showModal, setShowModal] = useState(false);
  const [step, setStep] = useState<ModalStep>('book');
  const [submitting, setSubmitting] = useState(false);
  const [authError, setAuthError] = useState('');
  const [resCode, setResCode] = useState('');
  const [isNewUser, setIsNewUser] = useState(false);
  const [showClaimModal, setShowClaimModal] = useState(false);
  const [claimSize, setClaimSize] = useState(2);
  const [claiming, setClaiming] = useState(false);
  const [claimCode, setClaimCode] = useState('');
  const [claimError, setClaimError] = useState('');
  const [userName, setUserName] = useState('');
  const [userFirstName, setUserFirstName] = useState('');
  const [loginHref, setLoginHref] = useState('/login');

  useEffect(() => {
    const path = window.location.pathname;
    const safe = path.startsWith('/') && !path.startsWith('//') ? path : '/';
    setLoginHref(`/login?next=${safe}`);
  }, []);

  // Book form
  const [form, setForm] = useState({
    firstName: '', lastName: '', email: '', party_size: '2', preferred_time: '12:00 pm',
  });

  // Auth
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [marketingOptIn, setMarketingOptIn] = useState(true);
  const [signInEmail, setSignInEmail] = useState('');
  const [signInPassword, setSignInPassword] = useState('');

  useEffect(() => {
    async function load() {
      const { data } = await supabase
        .from('restaurants')
        .select('*, deals(*)')
        .eq('slug', slug)
        .eq('is_active', true)
        .single();
      setR(data);
      setLoading(false);

      // Pre-fill if already signed in
      const loadUser = async (user: any) => {
        if (!user) { setUserFirstName(''); return; }
        try {
          const { data: profile } = await supabase
            .from('profiles')
            .select('name')
            .eq('id', user.id)
            .single();
          if (profile?.name) {
            const parts = profile.name.split(' ');
            const firstName = parts[0] || '';
            const lastName = parts.slice(1).join(' ') || '';
            setForm(f => ({ ...f, firstName, lastName, email: user.email || '' }));
            setUserName(profile.name);
            setUserFirstName(firstName);
          } else {
            // Logged in but no profile row — fall back to email prefix
            const emailPrefix = (user.email || 'there').split('@')[0];
            setForm(f => ({ ...f, email: user.email || '' }));
            setUserFirstName(emailPrefix);
          }
        } catch(e) {
          const emailPrefix = (user.email || 'there').split('@')[0];
          setUserFirstName(emailPrefix);
        }
      };
      try {
        const { data: { user } } = await supabase.auth.getUser();
        await loadUser(user);
      } catch(e) {}
      // Listen for auth changes (sign in / sign out while on this page)
      const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
        loadUser(session?.user ?? null);
      });
      // Note: cleanup happens via useEffect return below
    }
    load();
  }, [slug]);

  async function openModal() {
    setAuthError('');
    setPassword('');
    setStep('book');
    setShowModal(true);
  }

  async function handleReserve() {
    // Decide "signed in" from the actual session, not from whether we found
    // a profile name — a signed-in user with no profile row used to get sent
    // to "create a password", told they already have an account, and end up
    // saving a lead with no name.
    let user = null;
    try { user = (await supabase.auth.getUser()).data.user; } catch(e) {}
    if (user) {
      const fullName = userName || `${form.firstName} ${form.lastName}`.trim();
      if (!fullName) { setAuthError('Please enter your first and last name.'); return; }
      setSubmitting(true);
      await submitReservation(user.id, fullName);
    } else {
      // Not signed in — go to password step
      setStep('password');
    }
  }

  async function handleCreateAndReserve() {
    const pwErr = validatePassword(password);
    if (!password) { setAuthError('Create a password to continue.'); return; }
    if (pwErr) { setAuthError(pwErr); return; }
    if (password !== confirmPassword) {
      setAuthError('Passwords do not match. Please try again.'); return;
    }
    setSubmitting(true);
    setAuthError('');

    const { data, error } = await supabase.auth.signUp({
      email: form.email,
      password,
    });

    if (error) {
      // Email already exists — prompt sign in
      if (error.message.toLowerCase().includes('already')) {
        setAuthError('You already have an account. Sign in below.');
        setSignInEmail(form.email);
        setStep('signin');
      } else {
        setAuthError(error.message);
      }
      setSubmitting(false);
      return;
    }

    if (data.user) {
      await supabase.from('profiles').insert({
        id: data.user.id,
        name: `${form.firstName} ${form.lastName}`.trim(),
        email: form.email.trim().toLowerCase(),
        marketing_opt_in: marketingOptIn,
      }).then(({ error }) => { if (error) console.error('Profile save error:', error); });
      setUserFirstName(form.firstName);
      setUserName(`${form.firstName} ${form.lastName}`);
      setIsNewUser(true);
      await submitReservation(data.user.id, `${form.firstName} ${form.lastName}`.trim());
    }
  }

  async function handleSignInAndReserve() {
    if (!signInEmail || !signInPassword) { setAuthError('Enter your email and password.'); return; }
    setSubmitting(true);
    setAuthError('');

    const { data, error } = await supabase.auth.signInWithPassword({
      email: signInEmail,
      password: signInPassword,
    });

    if (error) {
      setAuthError('Incorrect email or password.');
      setSubmitting(false);
      return;
    }

    if (data.user) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('name')
        .eq('id', data.user.id)
        .single();
      // Returning user: use their saved name, falling back to what they typed.
      const fullName = profile?.name?.trim() || `${form.firstName} ${form.lastName}`.trim();
      if (!fullName) {
        setAuthError('Please add your first and last name, then tap "Email me this lunch".');
        setStep('book');
        setSubmitting(false);
        return;
      }
      if (!form.email) setForm(f => ({ ...f, email: data.user!.email || '' }));
      await submitReservation(data.user.id, fullName, data.user.email || signInEmail);
    }
  }

  async function submitReservation(userId: string, fullName: string, email: string = form.email) {
    try {
      const res = await fetch('/api/reserve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          restaurant_id: r!.id,
          restaurant_name: r!.name,
          restaurant_email: null,
          user_id: userId,
          name: fullName,
          contact: email.trim().toLowerCase(),
          party_size: parseInt(form.party_size),
          preferred_time: form.preferred_time,
          note: null,
        }),
      });
      const data = await res.json();
      if (data.code) {
        setResCode(data.code);
        setStep('success');
      } else {
        setAuthError('Something went wrong. Please try again.');
      }
    } catch (e) {
      setAuthError('Something went wrong. Please try again.');
    }
    setSubmitting(false);
  }

  if (loading) return (
    <main className="min-h-screen bg-white flex items-center justify-center">
      <div className="text-center">
        <div className="text-5xl mb-4">🍽️</div>
        <p className="text-gray-400">Loading...</p>
      </div>
    </main>
  );

  if (!r) return (
    <main className="min-h-screen bg-white flex items-center justify-center px-4">
      <div className="text-center">
        <div className="text-5xl mb-4">🍽️</div>
        <h1 className="text-2xl font-bold text-gray-900 mb-2">This lunch isn&apos;t available right now</h1>
        <p className="text-gray-500 mb-4">It may have been removed or is no longer listed.</p>
        <a href="/" className="text-[#4A9FD5] hover:underline">Browse other lunches →</a>
      </div>
    </main>
  );

  function handleShare() {
    const url = window.location.href;
    const text = `Check out this lunch special at ${r?.name} — ${r?.deals?.[0]?.special} for $${r?.deals?.[0]?.price}!`;
    if (navigator.share) {
      navigator.share({ title: 'Let\'s Get Lunch', text, url }).catch(() => {});
    } else {
      navigator.clipboard.writeText(url);
      alert('Link copied!');
    }
  }

  const deal = r.deals?.[0];

  async function handleClaimClick() {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) {
      window.location.href = `/signup?next=/restaurants/${r.slug}`;
      return;
    }
    setShowClaimModal(true);
  }

  async function submitClaim() {
    setClaiming(true);
    setClaimError('');
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) { setClaimError('Please sign in again.'); setClaiming(false); return; }
      const res = await fetch('/api/claim', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ deal_id: deal?.id, party_size: claimSize }),
      });
      const data = await res.json();
      if (res.ok && data.display_code) {
        setClaimCode(data.display_code);
      } else if (data.error === 'already_claimed') {
        setClaimError('You already claimed this lunch today.');
      } else {
        setClaimError('Something went wrong. Please try again.');
      }
    } catch (e) {
      setClaimError('Something went wrong. Please try again.');
    }
    setClaiming(false);
  }
  const inputClass = "w-full border border-gray-200 rounded-xl px-4 py-3.5 text-base focus:outline-none focus:border-[#4A9FD5]";
  const labelClass = "block text-sm font-medium text-gray-700 mb-1.5";

  return (
    <main className="min-h-screen bg-white">
      <nav className="sticky top-0 z-50 bg-white border-b border-gray-100 px-4 pb-3 pt-[calc(12px+env(safe-area-inset-top))] flex items-center justify-between">
        <a href="/" className="text-[#4A9FD5] text-sm font-medium">&larr; Back to results</a>
        {userFirstName ? (
          <AccountMenu userFirstName={userFirstName} />
        ) : (
          <a href={loginHref} rel="nofollow" className="text-sm bg-[#4A9FD5] text-white px-4 py-1.5 rounded-full font-medium hover:bg-[#3a8fc5]">Sign in</a>
        )}
      </nav>

      <div className="max-w-2xl mx-auto px-4 py-8">
        {/* Hero photo */}
        {(activePhoto || r.photo_url) ? (
          <div className="w-full h-64 rounded-2xl overflow-hidden mb-3">
            <img src={activePhoto || r.photo_url!} alt={r.name} className="w-full h-full object-cover transition-all duration-300" />
          </div>
        ) : (
          <div className="w-full h-64 bg-[#EEF6FC] rounded-2xl flex items-center justify-center text-8xl mb-3">
            {r.emoji}
          </div>
        )}

        {/* Thumbnail strip */}
        {(r.photo_url || (r.photo_urls && r.photo_urls.length > 0)) && (
          <div className="flex gap-2 mb-6 overflow-x-auto pb-1">
            {r.photo_url && (
              <div onMouseEnter={() => setActivePhoto(r.photo_url)} onMouseLeave={() => setActivePhoto(null)}
                className={`w-28 h-20 rounded-xl overflow-hidden flex-shrink-0 cursor-pointer border-2 transition-all ${(!activePhoto || activePhoto === r.photo_url) ? 'border-[#4A9FD5]' : 'border-transparent'}`}>
                <img src={r.photo_url} alt={r.name} className="w-full h-full object-cover" />
              </div>
            )}
            {r.photo_urls && r.photo_urls.map((url, i) => (
              <div key={i} onMouseEnter={() => setActivePhoto(url)} onMouseLeave={() => setActivePhoto(null)}
                className={`w-28 h-20 rounded-xl overflow-hidden flex-shrink-0 cursor-pointer border-2 transition-all ${activePhoto === url ? 'border-[#4A9FD5]' : 'border-transparent'}`}>
                <img src={url} alt={`${r.name} photo ${i + 2}`} className="w-full h-full object-cover" />
              </div>
            ))}
          </div>
        )}

        <div className="flex items-start justify-between mb-2">
          <div>
            <h1 className="text-3xl font-bold text-gray-900">{r.name}</h1>
            <p className="text-gray-500 mt-1">{r.neighborhood} · {r.cuisine}</p>
          </div>
          <div className="text-right">
            <span className="text-3xl font-bold text-[#4A9FD5]">${deal?.price}</span>
            <p className="text-xs text-gray-400">per person {PRICE_NOTE_SHORT}</p>
          </div>
        </div>

        {r.bio && <p className="text-gray-500 text-sm mb-4 leading-relaxed">{r.bio}</p>}
        <p className="text-gray-400 text-sm mb-6">Prix-fixe lunch</p>

        <div className="bg-[#EEF6FC] rounded-2xl p-6 mb-6">
          <h2 className="font-semibold text-gray-900 mb-3 text-lg">Today&apos;s lunch special</h2>
          {deal?.is_exclusive && (
            <span className="inline-block mb-3 text-xs font-semibold bg-[#4A9FD5] text-white px-3 py-1 rounded-full">
              ✦ Exclusive to Let&apos;s Get Lunch members
            </span>
          )}
          <p className="text-gray-700 text-base leading-relaxed mb-4">{deal?.special}</p>
          <div className="flex gap-4 text-sm text-gray-600">
            <span>🕐 {r.hours}</span>
            {deal?.days && deal.days.length < 7 && (
              <span>📅 {deal.days.length === 5 && !deal.days.includes('Sat') && !deal.days.includes('Sun') ? 'Mon–Fri' : deal.days.join(', ')}</span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 mb-6">
          <div className={`rounded-xl p-4 text-sm font-medium flex flex-col items-center gap-1 ${r.work_friendly ? 'bg-blue-50 text-[#4A9FD5]' : 'bg-gray-50 text-gray-400'}`}>
            <span>💻</span>
            <span>{r.work_friendly ? 'Laptop ok' : 'No laptops'}</span>
          </div>
          <div className={`rounded-xl p-4 text-sm font-medium flex flex-col items-center gap-1 ${r.wifi ? 'bg-blue-50 text-[#4A9FD5]' : 'bg-gray-50 text-gray-400'}`}>
            <span>📶</span>
            <span>{r.wifi ? 'Free WiFi' : 'No WiFi'}</span>
          </div>
        </div>

        <div className="border border-gray-100 rounded-xl p-4 mb-8 flex items-center gap-3">
          <span className="text-xl">📍</span>
          <div>
            <p className="text-sm font-medium text-gray-900">{r.address}</p>
            <a href={`https://maps.google.com/?q=${encodeURIComponent(r.address)}`} target="_blank" rel="noopener noreferrer"
              className="text-xs text-[#4A9FD5] hover:underline">Open in Google Maps</a>
          </div>
        </div>

        {deal?.is_exclusive ? (
          <>
            <button onClick={handleClaimClick}
              className="w-full bg-[#4A9FD5] text-white py-4 rounded-xl font-semibold text-lg hover:bg-[#3a8fc5] transition-colors mb-3">
              Claim this exclusive lunch
            </button>
            <p className="text-center text-xs text-gray-400">Free account required · No reservation needed</p>
          </>
        ) : (
          <>
            <button onClick={openModal}
              className="w-full bg-[#4A9FD5] text-white py-4 rounded-xl font-semibold text-lg hover:bg-[#3a8fc5] transition-colors mb-3">
              Get this lunch special
            </button>
            <p className="text-center text-xs text-gray-400">Free · We&apos;ll show you how to grab it</p>
          </>
        )}

        <button onClick={handleShare}
          className="w-full border border-gray-200 text-gray-600 py-3 rounded-xl font-medium text-sm hover:bg-gray-50 transition-colors mt-3 flex items-center justify-center gap-2">
          📤 Share this special with a friend
        </button>
      </div>

      {/* Claim Modal */}
      {showClaimModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => { setShowClaimModal(false); setClaimCode(''); setClaimError(''); }}>
          <div className="bg-white rounded-t-3xl sm:rounded-2xl w-full sm:max-w-md p-6"
            onClick={(e) => e.stopPropagation()}>
            {!claimCode ? (
              <>
                <h2 className="text-xl font-bold text-gray-900 mb-1">Claim this exclusive lunch</h2>
                <p className="text-sm text-gray-500 mb-5">{r.name}</p>
                <label className="block text-sm font-medium text-gray-700 mb-1.5">How many people?</label>
                <select value={claimSize} onChange={(e) => setClaimSize(Number(e.target.value))}
                  className="w-full border border-gray-200 rounded-xl px-4 py-3.5 text-base mb-5">
                  {[1,2,3,4,5,6,7,8].map(n => (
                    <option key={n} value={n}>{n} {n === 1 ? 'person' : 'people'}</option>
                  ))}
                </select>
                {claimError && <p className="text-sm text-red-600 mb-3">{claimError}</p>}
                <button onClick={submitClaim} disabled={claiming}
                  className="w-full bg-[#4A9FD5] text-white py-4 rounded-xl font-semibold text-lg hover:bg-[#3a8fc5] disabled:opacity-50">
                  {claiming ? 'Claiming...' : 'Get my code'}
                </button>
              </>
            ) : (
              <>
                <h2 className="text-xl font-bold text-gray-900 mb-1">Your lunch code</h2>
                <p className="text-sm text-gray-500 mb-4">{r.name}</p>
                <div className="bg-[#EEF6FC] rounded-2xl p-6 text-center mb-4">
                  <p className="text-3xl font-bold text-[#4A9FD5] tracking-wider">{claimCode}</p>
                </div>
                <p className="text-sm text-gray-700 mb-2"><strong>No reservation needed</strong> — just walk in during lunch hours and show this code to your server or at the host stand.</p>
                <p className="text-sm text-gray-600 mb-1">{deal?.special}</p>
                {(deal?.price || deal?.price === 0) && (
                  <p className="text-sm text-gray-600 mb-1">${deal.price} per person · {PRICE_NOTE_LONG}</p>
                )}
                <p className="text-sm text-gray-600 mb-1">🕐 {r.hours}</p>
                <p className="text-sm text-gray-600 mb-5">📍 {r.address}</p>
                <button onClick={() => { setShowClaimModal(false); setClaimCode(''); }}
                  className="w-full border border-gray-200 text-gray-700 py-3 rounded-xl font-medium">
                  Done
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowModal(false)}>
          <div className="bg-white rounded-t-3xl sm:rounded-2xl w-full sm:max-w-md max-h-[92vh] overflow-y-auto relative"
            onClick={e => e.stopPropagation()}>
            <div className="p-6">
              {/* Handle bar for mobile */}
              <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5 sm:hidden" />

              <button onClick={() => setShowModal(false)} aria-label="Close"
                className="absolute top-4 right-4 w-9 h-9 flex items-center justify-center rounded-full bg-gray-100 text-gray-500 hover:bg-gray-200 hover:text-gray-700 text-xl leading-none z-10">×</button>

              {/* STEP: book */}
              {step === 'book' && (
                <>
                  <h2 className="text-xl font-bold text-gray-900 mb-1">Get this lunch</h2>
                  <p className="text-sm text-gray-500 mb-6">{r.name} · ${deal?.price} per person {PRICE_NOTE_SHORT}</p>

                  {authError && <p className="text-red-500 text-sm bg-red-50 px-4 py-3 rounded-xl mb-4">{authError}</p>}

                  <div className="space-y-4">
                    {!userName && (
                      <>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className={labelClass}>First name</label>
                            <input value={form.firstName} onChange={e => setForm(f => ({ ...f, firstName: e.target.value }))}
                              placeholder="First" className={inputClass} />
                          </div>
                          <div>
                            <label className={labelClass}>Last name</label>
                            <input value={form.lastName} onChange={e => setForm(f => ({ ...f, lastName: e.target.value }))}
                              placeholder="Last" className={inputClass} />
                          </div>
                        </div>
                        <div>
                          <label className={labelClass}>Email (we&apos;ll send you this lunch so you don&apos;t forget)</label>
                          <input type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
                            placeholder="your@email.com" className={inputClass} />
                        </div>
                      </>
                    )}
                    <div>
                      <label className={labelClass}>Party size</label>
                      <select value={form.party_size} onChange={e => setForm(f => ({ ...f, party_size: e.target.value }))}
                        className={inputClass}>
                        {Array.from({ length: 12 }, (_, i) => i + 1).map(n => (
                          <option key={n} value={n}>{n} {n === 1 ? 'person' : 'people'}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelClass}>Preferred time</label>
                      <select value={form.preferred_time} onChange={e => setForm(f => ({ ...f, preferred_time: e.target.value }))}
                        className={inputClass}>
                        {['11:00 am','11:30 am','12:00 pm','12:30 pm','1:00 pm','1:30 pm','2:00 pm','2:30 pm','3:00 pm'].map(t => (
                          <option key={t}>{t}</option>
                        ))}
                      </select>
                    </div>

                    <button onClick={handleReserve} disabled={submitting}
                      className="w-full bg-[#4A9FD5] text-white py-4 rounded-xl font-semibold text-lg hover:bg-[#3a8fc5] transition-colors disabled:opacity-50 mt-2">
                      {submitting ? 'One moment...' : 'Email me this lunch'}
                    </button>

                    {userName ? (
                      <p className="text-center text-xs text-gray-400">Signed in as {form.email}</p>
                    ) : (
                      <p className="text-center text-sm text-gray-500">
                        Already have an account?{' '}
                        <button onClick={() => { setSignInEmail(form.email); setStep('signin'); }}
                          className="text-[#4A9FD5] font-medium">Sign in</button>
                      </p>
                    )}
                  </div>
                </>
              )}

              {/* STEP: password — create account */}
              {step === 'password' && (
                <>
                  <button onClick={() => setStep('book')} className="text-[#4A9FD5] text-sm mb-4 block">← Back</button>
                  <h2 className="text-xl font-bold text-gray-900 mb-1">Almost done!</h2>
                  <p className="text-sm text-gray-500 mb-6">One last step — set a password so we can email you this lunch.</p>

                  <div className="space-y-4">
                    <div>
                      <label className={labelClass}>Create a password</label>
                      <PasswordInput value={password} onChange={setPassword}
                        placeholder="Create a password" autoComplete="new-password" className={inputClass} />
                      <p className="text-gray-500 text-xs mt-1">{PASSWORD_RULES}</p>
                    </div>
                    <div>
                      <label className={labelClass}>Confirm password</label>
                      <PasswordInput value={confirmPassword} onChange={setConfirmPassword}
                        placeholder="Type password again" autoComplete="new-password" className={inputClass} />
                      {confirmPassword && password !== confirmPassword && (
                        <p className="text-red-500 text-xs mt-1">Passwords do not match.</p>
                      )}
                    </div>
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input type="checkbox" checked={marketingOptIn} onChange={e => setMarketingOptIn(e.target.checked)}
                        className="mt-0.5 w-4 h-4 accent-[#4A9FD5]" />
                      <span className="text-sm text-gray-600">Send me new lunch specials as they go live.</span>
                    </label>
                    <FormError message={authError} />
                    <button onClick={handleCreateAndReserve} disabled={submitting}
                      className="w-full bg-[#4A9FD5] text-white py-4 rounded-xl font-semibold text-lg hover:bg-[#3a8fc5] transition-colors disabled:opacity-50">
                      {submitting ? 'Sending...' : 'Email me this lunch'}
                    </button>

                  </div>
                </>
              )}

              {/* STEP: sign in */}
              {step === 'signin' && (
                <>
                  <button onClick={() => setStep('book')} className="text-[#4A9FD5] text-sm mb-4 block">← Back</button>
                  <h2 className="text-xl font-bold text-gray-900 mb-1">Welcome back!</h2>
                  <p className="text-sm text-gray-500 mb-6">Sign in and we&apos;ll email you this lunch.</p>

                  <div className="space-y-4">
                    <div>
                      <label className={labelClass}>Email</label>
                      <input type="email" value={signInEmail} onChange={e => setSignInEmail(e.target.value)}
                        placeholder="your@email.com" className={inputClass} />
                    </div>
                    <div>
                      <label className={labelClass}>Password</label>
                      <PasswordInput value={signInPassword} onChange={setSignInPassword}
                        placeholder="Your password" autoComplete="current-password" className={inputClass} />
                    </div>
                    <p className="text-right">
                      <a href="/reset-password" className="text-xs text-[#4A9FD5] hover:underline">Forgot password?</a>
                    </p>
                    <FormError message={authError} />
                    <button onClick={handleSignInAndReserve} disabled={submitting}
                      className="w-full bg-[#4A9FD5] text-white py-4 rounded-xl font-semibold text-lg hover:bg-[#3a8fc5] transition-colors disabled:opacity-50">
                      {submitting ? 'Signing in...' : 'Sign In & Email Me This Lunch'}
                    </button>
                  </div>
                </>
              )}

              {/* STEP: success */}
              {step === 'success' && (
                <div className="text-center py-4">
                  <div className="text-5xl mb-3">🍽️</div>
                  <h2 className="text-2xl font-bold text-gray-900 mb-1">Got it — here&apos;s how to grab this lunch</h2>
                  <p className="text-gray-500 mb-4">We&apos;ve noted your interest in this lunch special at {r.name}</p>
                  <div className="bg-[#EEF6FC] rounded-2xl py-5 px-6 mb-4 text-left">
                    <p className="text-sm text-gray-700 mb-3">{r.name} isn&apos;t a Let&apos;s Get Lunch partner yet, so we can&apos;t book your table directly. Call ahead or just walk in — and mention you saw the lunch special on Let&apos;s Get Lunch.</p>
                    {r.phone && (
                      <a href={`tel:${r.phone.replace(/[^0-9+]/g, '')}`}
                        className="block w-full bg-[#4A9FD5] text-white text-center py-3 rounded-xl font-semibold mb-2 hover:bg-[#3a8fc5] transition-colors">
                        📞 Call {r.phone}
                      </a>
                    )}
                    {r.website && (
                      <a href={r.website} target="_blank" rel="noopener noreferrer"
                        className="block w-full border border-[#4A9FD5] text-[#4A9FD5] text-center py-3 rounded-xl font-semibold hover:bg-white transition-colors">
                        🌐 Visit website
                      </a>
                    )}
                  </div>
                  <div className="text-left bg-gray-50 rounded-xl px-4 py-3 mb-4">
                    <p className="text-xs text-gray-400 mb-1">Restaurant address</p>
                    <p className="text-sm font-medium text-gray-900">{r.address}</p>
                  </div>
                  <p className="text-sm text-gray-500 mb-4">We&apos;ve emailed this lunch to {form.email}</p>
                  <button onClick={() => setShowModal(false)}
                    className="w-full border border-gray-200 text-gray-700 py-4 rounded-xl font-medium text-lg hover:bg-gray-50">
                    Done
                  </button>
                  <button onClick={() => {
                    const text = `I just found a lunch special at ${r.name} on Let's Get Lunch! Check it out:`;
                    const url = window.location.href;
                    if (navigator.share) {
                      navigator.share({ title: 'Let\'s Get Lunch', text, url }).catch(() => {});
                    } else {
                      navigator.clipboard.writeText(url);
                      alert('Link copied!');
                    }
                  }}
                    className="w-full text-[#4A9FD5] py-3 rounded-xl font-medium text-sm hover:bg-[#EEF6FC] transition-colors mt-2">
                    📤 Tell a friend about this special
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <footer className="px-4 py-8 border-t border-gray-100 text-center mt-8">
        <p className="text-sm text-gray-400">© 2026 Let&apos;s Get Lunch NYC LLC</p>
        <p className="text-sm text-gray-400 mt-1"><a href="mailto:hello@letsgetlunch.nyc" className="hover:text-gray-600">hello@letsgetlunch.nyc</a></p>
      </footer>
    </main>
  );
}
