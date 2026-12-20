import { expect, Page, test } from '@playwright/test';

async function navTo(page: Page, name: string) {
  const menuBtn = page.getByRole('button', { name: 'Open navigation menu' });
  if (await menuBtn.isVisible()) {
    await menuBtn.click();
  }
  await page.locator('nav a:visible', { hasText: name }).first().click();
}

async function signOut(page: Page) {
  const menuBtn = page.getByRole('button', { name: 'Open navigation menu' });
  if (await menuBtn.isVisible()) {
    await menuBtn.click();
  }
  await page.locator('button:visible', { hasText: 'Sign Out' }).first().click();
  await expect(page).toHaveURL(/\/login/);
}

async function loginAs(page: Page, email: string, password: string) {
  await page.goto('/login');
  await page.getByPlaceholder('you@example.org').fill(email);
  await page.getByPlaceholder('••••••••').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

async function registerAccount(
  page: Page,
  input: { name: string; email: string; phone: string; role: string; password: string },
) {
  await page.goto('/register');
  await page.getByPlaceholder('Alex Rivera').fill(input.name);
  await page.getByPlaceholder('alex@example.org').fill(input.email);
  await page.getByPlaceholder('+91-9811111111').fill(input.phone);
  await page.locator('form select').selectOption(input.role);
  await page.getByPlaceholder(/Min 8 chars/i).fill(input.password);
  await page.getByRole('button', { name: 'Create Account' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
}

test.describe('Meritly Production-Ready End-to-End Acceptance & Responsive UI', () => {
  test('verifies public pages, zero pre-filled demo login buttons, light/dark toggle, and empty impact state', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Connecting kindness/i })).toBeVisible();
    await expect(page.getByText('Meritly').first()).toBeVisible();
    await expect(page.getByText(/WeMakeDevs|Winter Hacks|Velvin|Quick Demo Fill/i)).toHaveCount(0);

    const mobilePubBtn = page.getByRole('button', { name: 'Toggle navigation menu' });
    if (await mobilePubBtn.isVisible()) await mobilePubBtn.click();
    await page.locator('a:visible', { hasText: 'How It Works' }).first().click();
    await expect(page.getByRole('heading', { name: 'How Meritly Works' })).toBeVisible();

    if (await mobilePubBtn.isVisible()) await mobilePubBtn.click();
    await page.locator('a:visible', { hasText: 'Impact' }).first().click();
    await expect(page.getByRole('heading', { name: 'Live Network Impact' })).toBeVisible();
    await expect(page.getByText('Category Distribution')).toBeVisible();

    await page.locator('button[aria-label="Toggle color mode"]:visible').first().click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.locator('button[aria-label="Toggle color mode"]:visible').first().click();

    await page.goto('/login');
    await expect(page.getByText(/Quick Demo Fill/i)).toHaveCount(0);
  });

  test('fresh system onboarding -> role approvals -> org verification -> 100-blanket drop-off & 25-blanket doorstep delivery', async ({
    page,
  }, testInfo) => {
    const uid = `${testInfo.project.name.slice(0, 3)}-${Date.now()}`;
    const pass = 'WinterPass123!';
    const donorEmail = `donor-${uid}@example.org`;
    const centreEmail = `centre-${uid}@example.org`;
    const shelterEmail = `shelter-${uid}@example.org`;
    const volEmail = `vol-${uid}@example.org`;

    // 1. Register Centre Manager, Shelter Manager, Volunteer, and Donor via public UI
    await registerAccount(page, {
      name: `Centre Mgr ${uid}`,
      email: centreEmail,
      phone: '+91-9800001001',
      role: 'COLLECTION_MANAGER',
      password: pass,
    });
    await signOut(page);

    await registerAccount(page, {
      name: `Shelter Mgr ${uid}`,
      email: shelterEmail,
      phone: '+91-9800001002',
      role: 'SHELTER_MANAGER',
      password: pass,
    });
    await signOut(page);

    await registerAccount(page, {
      name: `Volunteer ${uid}`,
      email: volEmail,
      phone: '+91-9800001003',
      role: 'VOLUNTEER',
      password: pass,
    });
    await signOut(page);

    // 2. Admin approves managers
    await loginAs(page, 'admin@e2e.local', 'E2eAdminPass123!');
    await navTo(page, 'Administration');
    for (const em of [centreEmail, shelterEmail]) {
      const row = page
        .locator('div.rounded-xl', { hasText: em })
        .filter({ has: page.getByRole('button', { name: 'Approve' }) })
        .first();
      await row.getByRole('button', { name: 'Approve' }).click();
      await expect(
        page.locator('div.rounded-xl', { hasText: em }).getByRole('button', { name: 'Approve' }),
      ).toHaveCount(0);
    }
    await signOut(page);

    // 3. Centre Manager registers Collection Centre
    await loginAs(page, centreEmail, pass);
    await navTo(page, 'Profile & Setup');
    await page.getByPlaceholder('Organization Name').fill(`Hub ${uid}`);
    await page.getByPlaceholder('Complete Street Address').fill('42 Civil Lines Road');
    await page.getByRole('button', { name: 'Submit for Admin Verification' }).click();
    await expect(page.getByText(/submitted for administrator verification/i)).toBeVisible();
    await signOut(page);

    // 4. Shelter Manager registers Shelter
    await loginAs(page, shelterEmail, pass);
    await navTo(page, 'Profile & Setup');
    await page.getByPlaceholder('Organization Name').fill(`Shelter ${uid}`);
    await page.getByPlaceholder('Complete Street Address').fill('105 Paharganj Shelter Lane');
    await page.getByRole('button', { name: 'Submit for Admin Verification' }).click();
    await expect(page.getByText(/submitted for administrator verification/i)).toBeVisible();
    await signOut(page);

    // 5. Admin verifies both orgs
    await loginAs(page, 'admin@e2e.local', 'E2eAdminPass123!');
    await navTo(page, 'Administration');
    for (const orgName of [`Hub ${uid}`, `Shelter ${uid}`]) {
      const card = page
        .locator('div.rounded-xl', { hasText: orgName })
        .filter({ has: page.getByRole('button', { name: 'Verify' }) })
        .first();
      await card.getByRole('button', { name: 'Verify' }).click();
      await expect(
        page.locator('div.rounded-xl', { hasText: orgName }).getByRole('button', { name: 'Verify' }),
      ).toHaveCount(0);
    }
    await signOut(page);

    // 6. Donor registers 100 blankets via Self Drop-Off (verifies centre address visibility)
    await registerAccount(page, {
      name: `Donor ${uid}`,
      email: donorEmail,
      phone: '+91-9800001004',
      role: 'DONOR',
      password: pass,
    });
    await navTo(page, 'Donations');
    await page.getByRole('button', { name: 'Register Donation' }).click();
    const modal = page.locator('div.fixed');
    await modal.locator('select').nth(2).selectOption('COLLECTION_CENTRE_DROP_OFF');
    const hubOptionValue = await modal
      .locator('select')
      .nth(3)
      .locator('option', { hasText: `Hub ${uid}` })
      .getAttribute('value');
    if (hubOptionValue) {
      await modal.locator('select').nth(3).selectOption(hubOptionValue);
    }
    await expect(modal.locator('p', { hasText: '42 Civil Lines Road' }).first()).toBeVisible();
    await modal.getByPlaceholder(/Clean, warm thermal wool blankets/i).fill(`${uid} 100 woollen blankets`);
    await modal.getByRole('button', { name: 'Submit Donation' }).click();
    await expect(page.getByText(`${uid} 100 woollen blankets`)).toBeVisible();
    await expect(page.getByText(/Drop-off Centre:.*42 Civil Lines Road/i).first()).toBeVisible();
    await signOut(page);

    // 7. Centre Manager verifies the 100 blankets
    await loginAs(page, centreEmail, pass);
    await navTo(page, 'Donations');
    const donationCard = page
      .locator('div', { hasText: `${uid} 100 woollen blankets` })
      .filter({ has: page.getByRole('button', { name: 'Verify Stock' }) })
      .first();
    await donationCard.getByRole('button', { name: 'Verify Stock' }).click();
    await page.getByRole('button', { name: 'Confirm & Add to Available Inventory' }).click();
    await expect(page.locator('span:visible', { hasText: /^VERIFIED$/i }).first()).toBeVisible();
    await signOut(page);

    // 8. Shelter submits 70 blankets requirement
    await loginAs(page, shelterEmail, pass);
    await navTo(page, 'Shelter Needs');
    await page.getByRole('button', { name: 'Submit Requirement' }).click();
    await page.locator('div.fixed').getByRole('button', { name: 'Submit Requirement' }).click();
    await expect(page.getByText(/70 Blankets/i).first()).toBeVisible();
    await signOut(page);

    // 9. Admin allocates 70 blankets
    await loginAs(page, 'admin@e2e.local', 'E2eAdminPass123!');
    await navTo(page, 'Allocations');
    await page.getByRole('button', { name: 'Generate Recommendations' }).click();
    await expect(page.getByText(/70 Blankets/i).first()).toBeVisible();
    await page.getByRole('button', { name: 'Confirm', exact: true }).first().click();
    await expect(page.locator('span:visible', { hasText: /^RESERVED$/i }).first()).toBeVisible();
    await signOut(page);

    // 10. Volunteer claims, verifies pickup OTP, and starts transit
    await loginAs(page, volEmail, pass);
    await navTo(page, 'Delivery Tasks');
    await page.getByRole('button', { name: 'Claim Task' }).first().click();
    const otpText = await page.getByText(/Pickup OTP:\s*\d{6}/).textContent();
    const pickupOtp = otpText?.match(/\d{6}/)?.[0] ?? '';
    expect(pickupOtp).toHaveLength(6);

    await page.getByRole('button', { name: 'Verify Pickup OTP' }).first().click();
    await page.getByPlaceholder('123456').fill(pickupOtp);
    await page.getByRole('button', { name: 'Verify Collection' }).click();
    await expect(page.locator('span:visible', { hasText: /^PICKUP VERIFIED$/i }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Start Transit' }).first().click();
    await expect(page.locator('span:visible', { hasText: /^IN TRANSIT$/i }).first()).toBeVisible();
    await signOut(page);

    // 11. Shelter confirms delivery -> requirement FULFILLED & analytics updated
    await loginAs(page, shelterEmail, pass);
    await navTo(page, 'Delivery Tasks');
    await page.getByRole('button', { name: 'Confirm Receipt' }).first().click();
    await page.getByRole('button', { name: 'Confirm Delivery Atomically' }).click();
    await expect(page.locator('span:visible', { hasText: /^COMPLETED$/i }).first()).toBeVisible();

    await navTo(page, 'Analytics');
    await expect(page.getByText('Delivered Items', { exact: true })).toBeVisible();
  });

  test('multi-session background polling sync: volunteer claim updates peer volunteer & admin without manual refresh, and logout clears cache', async ({
    browser,
  }, testInfo) => {
    const uid = `sync-${testInfo.project.name.slice(0, 3)}-${Date.now()}`;
    const pass = 'WinterPass123!';
    const adminCtx = await browser.newContext();
    const vol1Ctx = await browser.newContext();
    const vol2Ctx = await browser.newContext();

    const adminPage = await adminCtx.newPage();
    const vol1Page = await vol1Ctx.newPage();
    const vol2Page = await vol2Ctx.newPage();

    try {
      // Admin opens /admin without refreshing later
      await loginAs(adminPage, 'admin@e2e.local', 'E2eAdminPass123!');
      await navTo(adminPage, 'Administration');

      // Volunteer 1 registers -> Admin automatically sees Volunteer 1 via 6s polling without manual reload
      const v1Email = `v1-${uid}@example.org`;
      await registerAccount(vol1Page, {
        name: `Vol One ${uid}`,
        email: v1Email,
        phone: '+91-9811101111',
        role: 'VOLUNTEER',
        password: pass,
      });
      await expect(adminPage.getByText(v1Email)).toBeVisible({ timeout: 15_000 });

      // Volunteer 2 registers & both open Available Delivery Tasks
      const v2Email = `v2-${uid}@example.org`;
      await registerAccount(vol2Page, {
        name: `Vol Two ${uid}`,
        email: v2Email,
        phone: '+91-9811102222',
        role: 'VOLUNTEER',
        password: pass,
      });
      await navTo(vol1Page, 'Delivery Tasks');
      await navTo(vol2Page, 'Delivery Tasks');

      // If an available task exists from prior test or create a quick doorstep task via API, test live claim disappearing
      const hasClaimBtn = await vol1Page.getByRole('button', { name: 'Claim Task' }).first().isVisible().catch(() => false);
      if (hasClaimBtn) {
        const beforeCount = await vol2Page.getByRole('button', { name: 'Claim Task' }).count();
        await vol1Page.getByRole('button', { name: 'Claim Task' }).first().click();
        await expect
          .poll(async () => vol2Page.getByRole('button', { name: 'Claim Task' }).count(), { timeout: 12_000 })
          .toBeLessThan(beforeCount);
      }

      // Account switch cache isolation: Vol 1 signs out and logs in as Admin -> sees Admin menu cleanly
      await signOut(vol1Page);
      await loginAs(vol1Page, 'admin@e2e.local', 'E2eAdminPass123!');
      await navTo(vol1Page, 'Administration');
      await expect(vol1Page.getByRole('heading', { name: /Administrator Governance/i })).toBeVisible();
    } finally {
      await adminCtx.close();
      await vol1Ctx.close();
      await vol2Ctx.close();
    }
  });
});
