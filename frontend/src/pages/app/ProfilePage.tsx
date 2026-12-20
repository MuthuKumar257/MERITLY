import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, KeyRound, MapPin, Plus, Save, Trash2, UserCircle } from 'lucide-react';
import { Button, Card, Modal, StatusBadge } from '../../components/ui';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { AppLayout } from '../../layouts/AppLayout';
import { apiFetch } from '../../services/api';
import { Paginated, SavedAddress, VehicleType } from '../../types/api';
import { invalidateAllOperationalQueries, POLL_INTERVALS } from '../../utils/querySync';

const VEHICLE_OPTIONS: VehicleType[] = ['WALKING', 'BICYCLE', 'MOTORCYCLE', 'CAR', 'VAN', 'TRUCK'];

export function ProfilePage() {
  const { user, changePassword, refreshUser } = useAuth();
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [available, setAvailable] = useState(user?.volunteerProfile?.available ?? true);
  const [vehicleType, setVehicleType] = useState<VehicleType>(user?.volunteerProfile?.vehicleType ?? 'CAR');
  const [capacity, setCapacity] = useState(user?.volunteerProfile?.carryingCapacity ?? 100);
  const [preferredArea, setPreferredArea] = useState(
    user?.volunteerProfile?.preferredServiceArea ?? 'Central Delhi',
  );
  const [maxTravelKm, setMaxTravelKm] = useState(user?.volunteerProfile?.maxTravelDistanceKm ?? 30);
  const [pickupTimes, setPickupTimes] = useState(
    user?.volunteerProfile?.availablePickupTimes?.join(', ') ?? '09:00 - 12:00, 14:00 - 18:00',
  );
  const [volAddress, setVolAddress] = useState(user?.volunteerProfile?.location?.address ?? '');

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Saved address modal state
  const [addrModalOpen, setAddrModalOpen] = useState(false);
  const [addrLabel, setAddrLabel] = useState('Home');
  const [addrContact, setAddrContact] = useState(user?.name ?? '');
  const [addrPhone, setAddrPhone] = useState(user?.phone ?? '+91-9876543210');
  const [addrHouse, setAddrHouse] = useState('');
  const [addrStreet, setAddrStreet] = useState('');
  const [addrArea, setAddrArea] = useState('');
  const [addrCity, setAddrCity] = useState('New Delhi');
  const [addrDistrict, setAddrDistrict] = useState('New Delhi');
  const [addrState, setAddrState] = useState('Delhi');
  const [addrPin, setAddrPin] = useState('110001');
  const [addrLandmark, setAddrLandmark] = useState('');

  // Org registration state
  const [orgName, setOrgName] = useState('');
  const [orgAddress, setOrgAddress] = useState('');
  const [orgCity, setOrgCity] = useState('New Delhi');
  const [orgState, setOrgState] = useState('Delhi');
  const [orgPinCode, setOrgPinCode] = useState('110001');
  const [orgPhone, setOrgPhone] = useState('+91-9800000188');
  const [orgCapacityOrCount, setOrgCapacityOrCount] = useState(500);
  const [orgHours, setOrgHours] = useState('09:00 - 18:00');
  const [orgContactPerson, setOrgContactPerson] = useState(user?.name ?? '');

  const { data: savedAddresses } = useQuery({
    queryKey: ['my-addresses'],
    queryFn: () => apiFetch<Paginated<SavedAddress>>('/addresses?limit=25'),
    enabled: user?.role === 'DONOR' || user?.role === 'ADMIN',
    refetchInterval: POLL_INTERVALS.OPERATIONS,
    refetchIntervalInBackground: false,
  });

  useEffect(() => {
    if (!user) return;
    setName(user.name ?? '');
    setPhone(user.phone ?? '');
    if (user.volunteerProfile) {
      setAvailable(user.volunteerProfile.available);
      setVehicleType(user.volunteerProfile.vehicleType);
      setCapacity(user.volunteerProfile.carryingCapacity);
      setPreferredArea(user.volunteerProfile.preferredServiceArea ?? 'Central Delhi');
      setMaxTravelKm(user.volunteerProfile.maxTravelDistanceKm ?? 30);
      setPickupTimes(user.volunteerProfile.availablePickupTimes?.join(', ') ?? '');
      setVolAddress(user.volunteerProfile.location?.address ?? '');
    }
  }, [user]);

  const profileMutation = useMutation({
    mutationFn: () =>
      apiFetch('/auth/me', {
        method: 'PATCH',
        body: {
          name,
          phone: phone || undefined,
          ...(user?.role === 'VOLUNTEER'
            ? {
                volunteerProfile: {
                  available,
                  vehicleType,
                  carryingCapacity: Number(capacity),
                  preferredServiceArea: preferredArea || undefined,
                  maxTravelDistanceKm: Number(maxTravelKm),
                  availablePickupTimes: pickupTimes
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean),
                  ...(volAddress.trim()
                    ? {
                        location: {
                          address: volAddress.trim(),
                          updatedAt: new Date().toISOString(),
                        },
                      }
                    : {}),
                },
              }
            : {}),
        },
      }),
    onSuccess: async () => {
      await refreshUser();
      invalidateAllOperationalQueries(qc);
      pushToast('success', 'Profile updated');
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const passwordMutation = useMutation({
    mutationFn: () => changePassword(currentPassword, newPassword),
    onSuccess: () => {
      pushToast('success', 'Password changed and old sessions revoked');
      setCurrentPassword('');
      setNewPassword('');
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const addAddressMutation = useMutation({
    mutationFn: () =>
      apiFetch('/addresses', {
        method: 'POST',
        body: {
          label: addrLabel,
          contactName: addrContact,
          mobileNumber: addrPhone,
          houseNumber: addrHouse,
          street: addrStreet,
          area: addrArea,
          city: addrCity,
          district: addrDistrict,
          state: addrState,
          pinCode: addrPin,
          landmark: addrLandmark || undefined,
          isDefault: (savedAddresses?.items.length ?? 0) === 0,
        },
      }),
    onSuccess: () => {
      pushToast('success', 'Pickup address saved');
      setAddrModalOpen(false);
      invalidateAllOperationalQueries(qc);
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const deleteAddressMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/addresses/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      pushToast('info', 'Address deleted');
      invalidateAllOperationalQueries(qc);
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  const createOrgMutation = useMutation({
    mutationFn: () => {
      if (user?.role === 'COLLECTION_MANAGER') {
        return apiFetch('/collection-centres', {
          method: 'POST',
          body: {
            name: orgName,
            location: { address: orgAddress, city: orgCity, state: orgState, pinCode: orgPinCode },
            operatingHours: orgHours,
            capacity: Number(orgCapacityOrCount),
            contactPhone: orgPhone,
          },
        });
      }
      return apiFetch('/shelters', {
        method: 'POST',
        body: {
          name: orgName,
          location: { address: orgAddress, city: orgCity, state: orgState, pinCode: orgPinCode },
          beneficiaryCount: Number(orgCapacityOrCount),
          authorizedContactPerson: orgContactPerson || user?.name || 'Shelter Manager',
          contactPhone: orgPhone,
          deliveryAvailability: orgHours,
        },
      });
    },
    onSuccess: () => {
      pushToast('success', 'Organization submitted for administrator verification');
      setOrgName('');
      setOrgAddress('');
      invalidateAllOperationalQueries(qc);
    },
    onError: (err: Error) => pushToast('error', err.message),
  });

  if (!user) return null;

  return (
    <AppLayout>
      <div className="max-w-4xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <UserCircle className="w-6 h-6 text-forest-600" /> Profile & Logistics Setup
          </h1>
          <p className="text-sm text-stone-600 dark:text-stone-400">
            Manage account details, password rotation, volunteer capacity, and saved pickup addresses.
          </p>
        </div>

        <Card className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold">{user.email}</p>
              <p className="text-xs text-stone-500">Role: {user.role.replaceAll('_', ' ')}</p>
            </div>
            <StatusBadge status={user.approvalStatus} />
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Full Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Phone</label>
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>
          </div>

          {user.role === 'VOLUNTEER' && (
            <div className="pt-4 border-t border-cream-200 dark:border-stone-800 space-y-4">
              <h2 className="font-semibold text-sm">Volunteer Courier Configuration</h2>
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Vehicle Type</label>
                  <select
                    value={vehicleType}
                    onChange={(e) => setVehicleType(e.target.value as VehicleType)}
                    className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  >
                    {VEHICLE_OPTIONS.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Carrying Capacity (items)</label>
                  <input
                    type="number"
                    min={1}
                    value={capacity}
                    onChange={(e) => setCapacity(Number(e.target.value))}
                    className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Max Travel Distance (km)</label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={maxTravelKm}
                    onChange={(e) => setMaxTravelKm(Number(e.target.value))}
                    className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Preferred Service Area</label>
                  <input
                    value={preferredArea}
                    onChange={(e) => setPreferredArea(e.target.value)}
                    className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Available Pickup Times</label>
                  <input
                    value={pickupTimes}
                    onChange={(e) => setPickupTimes(e.target.value)}
                    className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium mb-1">Volunteer Base / Starting Address</label>
                <input
                  value={volAddress}
                  onChange={(e) => setVolAddress(e.target.value)}
                  placeholder="Street, area, city"
                  className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
                />
              </div>

              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={available}
                  onChange={(e) => setAvailable(e.target.checked)}
                />
                Available for pickup and delivery tasks
              </label>
            </div>
          )}

          <Button onClick={() => profileMutation.mutate()} loading={profileMutation.isPending}>
            <Save className="w-4 h-4" /> Save Profile
          </Button>
        </Card>

        {(user.role === 'DONOR' || user.role === 'ADMIN') && (
          <Card className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold flex items-center gap-2">
                <MapPin className="w-4 h-4 text-forest-600" /> Saved Pickup Addresses
              </h2>
              <Button size="sm" onClick={() => setAddrModalOpen(true)}>
                <Plus className="w-4 h-4" /> Add Address
              </Button>
            </div>
            {!savedAddresses || savedAddresses.items.length === 0 ? (
              <p className="text-sm text-stone-500">No saved pickup addresses yet.</p>
            ) : (
              <div className="space-y-2.5">
                {savedAddresses.items.map((addr) => (
                  <div
                    key={addr.addressId}
                    className="rounded-xl border border-cream-200 dark:border-stone-800 p-3.5 flex items-start justify-between gap-3 text-sm"
                  >
                    <div>
                      <p className="font-semibold">
                        {addr.label} {addr.isDefault && '(Default)'}
                      </p>
                      <p className="text-xs text-stone-600 dark:text-stone-400">{addr.fullAddress}</p>
                      <p className="text-xs text-stone-500">
                        {addr.contactName} • {addr.mobileNumber}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => deleteAddressMutation.mutate(addr.addressId)}
                    >
                      <Trash2 className="w-4 h-4 text-red-500" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}

        {(user.role === 'COLLECTION_MANAGER' || user.role === 'SHELTER_MANAGER') && (
          <Card className="p-6 space-y-4">
            <h2 className="font-semibold flex items-center gap-2">
              <Building2 className="w-4 h-4 text-amberwarm-500" />{' '}
              {user.role === 'COLLECTION_MANAGER' ? 'Register Collection Centre' : 'Register Shelter'}
            </h2>
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="Organization Name"
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
              <input
                value={orgPhone}
                onChange={(e) => setOrgPhone(e.target.value)}
                placeholder="Contact Phone"
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>
            <input
              value={orgAddress}
              onChange={(e) => setOrgAddress(e.target.value)}
              placeholder="Complete Street Address"
              className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
            />
            <div className="grid sm:grid-cols-3 gap-3">
              <input
                value={orgCity}
                onChange={(e) => setOrgCity(e.target.value)}
                placeholder="City"
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
              <input
                value={orgState}
                onChange={(e) => setOrgState(e.target.value)}
                placeholder="State"
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
              <input
                value={orgPinCode}
                onChange={(e) => setOrgPinCode(e.target.value)}
                placeholder="PIN Code"
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="number"
                min={1}
                value={orgCapacityOrCount}
                onChange={(e) => setOrgCapacityOrCount(Number(e.target.value))}
                placeholder={user.role === 'COLLECTION_MANAGER' ? 'Storage Capacity' : 'Beneficiary Count'}
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
              <input
                value={orgHours}
                onChange={(e) => setOrgHours(e.target.value)}
                placeholder={user.role === 'COLLECTION_MANAGER' ? 'Operating Hours' : 'Delivery Availability'}
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>
            {user.role === 'SHELTER_MANAGER' && (
              <input
                value={orgContactPerson}
                onChange={(e) => setOrgContactPerson(e.target.value)}
                placeholder="Authorized Contact Person"
                className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            )}
            <Button
              disabled={user.approvalStatus !== 'APPROVED' || !orgName || !orgAddress}
              loading={createOrgMutation.isPending}
              onClick={() => createOrgMutation.mutate()}
            >
              Submit for Admin Verification
            </Button>
          </Card>
        )}

        <Card className="p-6 space-y-4">
          <h2 className="font-semibold flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-forest-600" /> Change Password
          </h2>
          <div className="grid sm:grid-cols-2 gap-3">
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Current password"
              className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
            />
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New strong password (min 8 chars)"
              className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
            />
          </div>
          <Button
            variant="secondary"
            loading={passwordMutation.isPending}
            disabled={!currentPassword || newPassword.length < 8}
            onClick={() => passwordMutation.mutate()}
          >
            Update Password
          </Button>
        </Card>

        <Modal open={addrModalOpen} onClose={() => setAddrModalOpen(false)} title="Save Pickup Address">
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <input
                value={addrLabel}
                onChange={(e) => setAddrLabel(e.target.value)}
                placeholder="Label (Home / Office)"
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
              <input
                value={addrContact}
                onChange={(e) => setAddrContact(e.target.value)}
                placeholder="Contact Name"
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>
            <input
              value={addrPhone}
              onChange={(e) => setAddrPhone(e.target.value)}
              placeholder="Mobile Number"
              className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                value={addrHouse}
                onChange={(e) => setAddrHouse(e.target.value)}
                placeholder="House / Building No."
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
              <input
                value={addrStreet}
                onChange={(e) => setAddrStreet(e.target.value)}
                placeholder="Street"
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                value={addrArea}
                onChange={(e) => setAddrArea(e.target.value)}
                placeholder="Area"
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
              <input
                value={addrCity}
                onChange={(e) => setAddrCity(e.target.value)}
                placeholder="City"
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
              <input
                value={addrPin}
                onChange={(e) => setAddrPin(e.target.value)}
                placeholder="PIN Code"
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={addrDistrict}
                onChange={(e) => setAddrDistrict(e.target.value)}
                placeholder="District"
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
              <input
                value={addrState}
                onChange={(e) => setAddrState(e.target.value)}
                placeholder="State"
                className="rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
              />
            </div>
            <input
              value={addrLandmark}
              onChange={(e) => setAddrLandmark(e.target.value)}
              placeholder="Landmark (optional)"
              className="w-full rounded-xl border border-cream-300 dark:border-stone-700 bg-cream-50 dark:bg-stone-800 px-3 py-2 text-sm"
            />
            <Button
              className="w-full"
              loading={addAddressMutation.isPending}
              disabled={!addrHouse || !addrStreet || !addrArea || !addrCity || !addrPin}
              onClick={() => addAddressMutation.mutate()}
            >
              Save Address
            </Button>
          </div>
        </Modal>
      </div>
    </AppLayout>
  );
}
