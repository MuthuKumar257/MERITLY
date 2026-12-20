import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Code2,
  ExternalLink,
  Lock,
  Mail,
  PackageCheck,
  ShieldCheck,
  Snowflake,
  Sparkles,
  Users,
} from 'lucide-react';
import { Button, Card, SkeletonCard } from '../../components/ui';
import { PublicLayout } from '../../layouts/PublicLayout';
import { apiFetch } from '../../services/api';
import { ITEM_CATEGORY_LABELS, ItemCategory, PublicImpactSummary } from '../../types/api';
import { POLL_INTERVALS } from '../../utils/querySync';

const CATEGORIES: Array<{ key: ItemCategory; desc: string; tip: string }> = [
  { key: 'BLANKETS', desc: 'Thermal fleece, wool, and heavy quilted blankets.', tip: 'Clean, dry, folded in bundles of 5–10.' },
  { key: 'JACKETS', desc: 'Insulated winter coats, parkas, and windbreakers.', tip: 'Check zippers and snaps before pickup.' },
  { key: 'SWEATERS', desc: 'Knit pullovers, thermals, and fleece layers.', tip: 'All adult and children sizes needed.' },
  { key: 'SHAWLS', desc: 'Heavy woollen wraps and emergency thermal shawls.', tip: 'Ideal for elderly shelter residents.' },
  { key: 'SOCKS', desc: 'Thick woollen and thermal winter socks.', tip: 'New or unworn pairs preferred.' },
  { key: 'GLOVES', desc: 'Insulated mittens and waterproof winter gloves.', tip: 'Keep pairs clipped or tied together.' },
  { key: 'WINTER_CAPS', desc: 'Beanies, knit caps, and ear-covering headwear.', tip: 'Essential for night shelter outreach.' },
  { key: 'OTHER_WINTER_ESSENTIALS', desc: 'Scarves, sleeping mats, and emergency thermal gear.', tip: 'Verified by volunteer or collection centre.' },
];

export function LandingPage() {
  return (
    <PublicLayout>
      <section className="relative overflow-hidden py-16 sm:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-2 gap-12 items-center">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-forest-50 dark:bg-forest-900/60 border border-forest-200 dark:border-forest-700 px-3.5 py-1 text-xs font-semibold text-forest-700 dark:text-forest-200">
              <Snowflake className="w-3.5 h-3.5 text-amberwarm-500" />
              Winter Relief Logistics Platform
            </span>
            <h1 className="mt-5 text-4xl sm:text-5xl font-extrabold tracking-tight text-stone-900 dark:text-white leading-tight">
              Connecting kindness.{' '}
              <span className="text-forest-600 dark:text-forest-400">Delivering warmth.</span>
            </h1>
            <p className="mt-5 text-base sm:text-lg text-stone-600 dark:text-stone-300 leading-relaxed max-w-xl">
              Meritly coordinates doorstep winter donations, verified shelters, collection centres, and
              volunteer couriers using deterministic priority allocation, atomic inventory transactions, and
              conflict-free delivery dispatch.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/register">
                <Button size="lg">
                  Donate or Volunteer
                  <ArrowRight className="w-4 h-4" />
                </Button>
              </Link>
              <Link to="/impact">
                <Button size="lg" variant="secondary">
                  View Live Impact
                </Button>
              </Link>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            {[
              {
                icon: ShieldCheck,
                title: 'Atomic Inventory Conservation',
                desc: '16-table DynamoDB design keeps pledged, available, reserved, in-transit, and delivered stock exact.',
              },
              {
                icon: Sparkles,
                title: 'Explainable Matching',
                desc: 'Weighted priority scoring balances Urgency, Unmet Demand, Haversine Proximity, and Waiting Time.',
              },
              {
                icon: Lock,
                title: 'Zero Duplicate Claims',
                desc: 'Optimistic conditional writes return HTTP 409 Conflict if two volunteers claim simultaneously.',
              },
              {
                icon: PackageCheck,
                title: 'Dual OTP Verification',
                desc: 'Donor pickup OTP and shelter receipt OTP prevent unverified or duplicate inventory updates.',
              },
            ].map((feature) => {
              const Icon = feature.icon;
              return (
                <Card key={feature.title} className="p-5">
                  <div className="p-2.5 w-fit rounded-xl bg-forest-50 dark:bg-forest-900/60 text-forest-600 dark:text-forest-300">
                    <Icon className="w-5 h-5" />
                  </div>
                  <h3 className="mt-3 text-sm font-semibold">{feature.title}</h3>
                  <p className="mt-1.5 text-xs text-stone-600 dark:text-stone-400 leading-relaxed">
                    {feature.desc}
                  </p>
                </Card>
              );
            })}
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function AboutPage() {
  const developers = [
    {
      name: 'Nagu Ganesh VR',
      role: 'Team Lead',
      title: 'Software Developer · Computer Science Undergraduate',
      education: 'B.E. Computer Science & Engineering, Dr. N. G. P. iTech (2028)',
      bio: 'Leads architecture, full-stack workflows, and backend problem-solving across Java, Python, SQL/MySQL, DSA, and NLP preprocessing systems (TokenTrim, AI Sign Language to Text Conversion).',
      skills: ['Java', 'Python', 'SQL / MySQL', 'JavaScript', 'DSA & OOP'],
      links: [
        { label: 'GitHub', href: 'https://github.com/vrnaguganesh', external: true },
        { label: 'LinkedIn', href: 'https://www.linkedin.com/in/nagu-ganesh-vr-762669371/', external: true },
        { label: 'vrnaguganesh@gmail.com', href: 'mailto:vrnaguganesh@gmail.com', external: false },
      ],
    },
    {
      name: 'Muthu Kumar M',
      role: 'Second Member',
      title: 'Full Stack Developer · Computer Science Undergraduate',
      education: 'B.E. Computer Science & Engineering, Dr. N.G.P. Institute of Technology (2028)',
      bio: 'Builds end-to-end web and mobile systems with React, Node.js, TypeScript, Python, Django, FastAPI, and cloud deployments (TokTrim, Alumnyx, CodeExam, CashFlow AI, Kitchen Manager).',
      skills: ['React & Node.js', 'Python / FastAPI', 'Django', 'Java & Rust', 'SQL / Cloud'],
      links: [
        { label: 'Portfolio', href: 'https://muthukumar725.vercel.app', external: true },
        { label: 'muthukumar82508@gmail.com', href: 'mailto:muthukumar82508@gmail.com', external: false },
      ],
    },
  ];

  return (
    <PublicLayout>
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-10">
        <div>
          <h1 className="text-3xl font-bold">About Meritly</h1>
          <p className="mt-3 text-base text-stone-600 dark:text-stone-300 leading-relaxed">
            Winter relief efforts often suffer from fragmented pickups, uneven shelter supply, duplicate volunteer
            claims, and inaccurate inventory counts. Meritly solves these operational gaps using atomic cloud
            transactions and deterministic priority allocation.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <Card className="p-5">
            <h2 className="font-semibold text-base text-forest-700 dark:text-forest-300">Problems Solved</h2>
            <ul className="mt-3 space-y-2 text-sm text-stone-600 dark:text-stone-400 list-disc pl-5">
              <li>Doorstep winter donation collection & direct shelter routing</li>
              <li>Unequal shelter distribution during cold waves</li>
              <li>Duplicate volunteer pickup claims via conditional locking</li>
              <li>Inaccurate inventory via immutable append-only transaction ledgers</li>
              <li>Safe requirement cancellation and reservation expiry release</li>
            </ul>
          </Card>
          <Card className="p-5">
            <h2 className="font-semibold text-base text-forest-700 dark:text-forest-300">Engineering Principles</h2>
            <ul className="mt-3 space-y-2 text-sm text-stone-600 dark:text-stone-400 list-disc pl-5">
              <li>Strict conservation of verified inventory across all states</li>
              <li>Privacy redaction of donor addresses before claim & after completion</li>
              <li>Deterministic scoring with administrator-configurable weights</li>
              <li>Least-privilege RBAC and dual OTP handoffs</li>
            </ul>
          </Card>
        </div>

        <section className="pt-2 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-forest-50 dark:bg-forest-900/60 border border-forest-200 dark:border-forest-700 px-3 py-1 text-xs font-semibold text-forest-700 dark:text-forest-200">
                <Users className="w-3.5 h-3.5 text-amberwarm-500" />
                Velvin Developers
              </span>
              <h2 className="mt-2.5 text-2xl font-bold text-stone-900 dark:text-white">
                About the Developers
              </h2>
              <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
                Built by <span className="font-semibold text-stone-800 dark:text-stone-200">Velvin Developers</span> to make humanitarian winter logistics transparent, reliable, and fair.
              </p>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-5">
            {developers.map((dev) => (
              <Card key={dev.name} className="p-6 flex flex-col justify-between space-y-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-lg font-bold text-stone-900 dark:text-white">{dev.name}</h3>
                      <p className="text-xs font-medium text-forest-700 dark:text-forest-300 mt-0.5">
                        {dev.title}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full bg-amberwarm-100 dark:bg-amberwarm-900/40 text-amberwarm-800 dark:text-amberwarm-200 border border-amberwarm-200 dark:border-amberwarm-700/60 px-2.5 py-0.5 text-xs font-semibold">
                      {dev.role}
                    </span>
                  </div>

                  <p className="text-xs text-stone-500 dark:text-stone-400">{dev.education}</p>
                  <p className="text-sm text-stone-600 dark:text-stone-300 leading-relaxed">{dev.bio}</p>

                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {dev.skills.map((skill) => (
                      <span
                        key={skill}
                        className="inline-flex items-center gap-1 rounded-lg bg-cream-100 dark:bg-stone-800 border border-cream-300 dark:border-stone-700 px-2 py-0.5 text-xs text-stone-700 dark:text-stone-300"
                      >
                        <Code2 className="w-3 h-3 text-forest-600 dark:text-forest-400" />
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="pt-3 border-t border-cream-200 dark:border-stone-800 flex flex-wrap gap-3">
                  {dev.links.map((link) => (
                    <a
                      key={link.label}
                      href={link.href}
                      target={link.external ? '_blank' : undefined}
                      rel={link.external ? 'noreferrer noopener' : undefined}
                      className="inline-flex items-center gap-1 text-xs font-medium text-forest-700 dark:text-forest-300 hover:underline"
                    >
                      {link.external ? (
                        <ExternalLink className="w-3.5 h-3.5" />
                      ) : (
                        <Mail className="w-3.5 h-3.5" />
                      )}
                      {link.label}
                    </a>
                  ))}
                </div>
              </Card>
            ))}
          </div>
        </section>
      </div>
    </PublicLayout>
  );
}

export function HowItWorksPage() {
  const steps = [
    { step: '1. Donor Registers Doorstep or Drop-off Pledge', desc: 'Donors enter item category, quantity, condition, and complete pickup address details or choose a saved address.' },
    { step: '2. Shelters Submit Verified Needs', desc: 'Verified shelters declare item category, requested quantity, urgency level (CRITICAL to LOW), and required-by date.' },
    { step: '3. Deterministic Matching & Atomic Reservation', desc: 'The allocation engine scores requirements using Urgency, Unmet Demand, Haversine Proximity, and Waiting Time, preferring direct donor-to-shelter delivery.' },
    { step: '4. Conflict-Free Volunteer Claim', desc: 'Nearby volunteers inspect redacted pickup areas and distance. DynamoDB conditional expressions guarantee only one volunteer claims a task.' },
    { step: '5. Donor Pickup OTP Verification', desc: 'Upon arrival, the volunteer verifies collection using the donor’s short-lived 6-digit OTP and records actual quantity collected.' },
    { step: '6. Shelter Receipt OTP & Analytics Update', desc: 'The shelter manager confirms delivery using a separate receipt OTP, fulfilling the requirement and updating live analytics.' },
  ];
  return (
    <PublicLayout>
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <h1 className="text-3xl font-bold">How Meritly Works</h1>
        <p className="mt-2 text-stone-600 dark:text-stone-300">
          End-to-end verified winter logistics from donor doorstep to shelter warmth.
        </p>
        <div className="mt-8 space-y-4">
          {steps.map((s) => (
            <Card key={s.step} className="p-5 flex items-start gap-4">
              <CheckCircle2 className="w-6 h-6 text-forest-600 dark:text-forest-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="font-semibold text-base">{s.step}</h2>
                <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">{s.desc}</p>
              </div>
            </Card>
          ))}
        </div>
      </div>
    </PublicLayout>
  );
}

export function CategoriesPage() {
  return (
    <PublicLayout>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        <h1 className="text-3xl font-bold">Accepted Winter Donation Categories</h1>
        <p className="mt-2 text-stone-600 dark:text-stone-300">
          All categories are tracked separately using category icons and text-based verification.
        </p>
        <div className="mt-8 grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {CATEGORIES.map((cat) => (
            <Card key={cat.key} className="p-5 flex flex-col justify-between">
              <div>
                <h2 className="font-semibold text-base text-forest-700 dark:text-forest-300">
                  {ITEM_CATEGORY_LABELS[cat.key]}
                </h2>
                <p className="mt-2 text-sm text-stone-600 dark:text-stone-400">{cat.desc}</p>
              </div>
              <p className="mt-4 pt-3 border-t border-cream-200 dark:border-stone-800 text-xs text-stone-500">
                Tip: {cat.tip}
              </p>
            </Card>
          ))}
        </div>
      </div>
    </PublicLayout>
  );
}

export function ImpactPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['public-impact'],
    queryFn: () => apiFetch<PublicImpactSummary>('/public/impact'),
    refetchInterval: POLL_INTERVALS.ANALYTICS,
    refetchIntervalInBackground: false,
  });

  return (
    <PublicLayout>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold">Live Network Impact</h1>
            <p className="mt-1 text-sm text-stone-600 dark:text-stone-400">
              Aggregate privacy-safe metrics computed directly from database records.
            </p>
          </div>
        </div>

        {isLoading ? (
          <div className="grid sm:grid-cols-3 gap-4">
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : error ? (
          <Card className="p-6 text-sm text-red-600">Unable to load live impact metrics right now.</Card>
        ) : data ? (
          <>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[
                { label: 'Total Pledged Donations', value: data.totals.totalPledgedDonations },
                { label: 'Verified Donations', value: data.totals.totalVerifiedDonations },
                { label: 'Items Delivered to Shelters', value: data.totals.deliveredInventory },
                { label: 'Verified Shelters', value: data.totals.activeShelters },
                { label: 'Approved Volunteers', value: data.totals.totalVolunteers },
                { label: 'Requirement Fulfilment', value: `${data.totals.requirementFulfilmentPct}%` },
              ].map((stat) => (
                <Card key={stat.label} className="p-5">
                  <p className="text-xs font-medium text-stone-500 uppercase tracking-wide">{stat.label}</p>
                  <p className="mt-2 text-3xl font-bold text-forest-700 dark:text-forest-300">{stat.value}</p>
                </Card>
              ))}
            </div>

            <div>
              <h2 className="text-xl font-bold mb-4">Category Distribution</h2>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {data.categoryDistribution.map((c) => (
                  <Card key={c.category} className="p-4">
                    <p className="font-semibold text-sm text-forest-700 dark:text-forest-300">
                      {ITEM_CATEGORY_LABELS[c.category]}
                    </p>
                    <p className="text-xs text-stone-500 mt-1">
                      Pledged: {c.pledgedQty} • Verified: {c.verifiedQty} • Delivered: {c.deliveredQty}
                    </p>
                  </Card>
                ))}
              </div>
            </div>
          </>
        ) : null}
      </div>
    </PublicLayout>
  );
}
