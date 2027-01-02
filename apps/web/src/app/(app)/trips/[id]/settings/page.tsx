'use client';
import { QueryStatus } from '@/components/common/QueryStatus';

import { useRef } from 'react';
import { useParams } from 'next/navigation';
import { useRouter } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import {
  TripMembers,
  TripArchive,
  TripCurrencySettings,
  TripDangerZone,
} from '@/components/trips/detail';

import {
  AddVirtualMemberDialog,
  AddFriendsToTripDialog,
  RegisterVirtualMemberDialog,
  LinkExistingMemberDialog,
} from '@/components/trips/DeferredDialogs';

// Small confirmation dialogs remain synchronous.
import {
  DeleteTripDialog,
  RemoveMemberDialog,
  ToggleAdminDialog,
  RegenerateShareCodeDialog,
} from '@/components/trips/detail/dialogs';

import { useTripSettingsPage } from '@/hooks/useTripSettingsPage';
import { LeaveTrip } from '@/components/trips/detail/LeaveTrip';

import { TripSettingsSkeleton } from '@/components/skeletons';
import { tripColumns } from '@/components/trips/space/tripLayout';
import { ErrorState } from '@/components/common';

export default function TripSettingsPage() {
  const router = useRouter();
  const params = useParams();
  const tripId = params.id as string;
  const tTrip = useTranslations('trip');
  const tTrips = useTranslations('trips');
  const inviteButton = useRef<HTMLButtonElement>(null);
  const restoreInviteFocus = (event: Event) => {
    event.preventDefault();
    inviteButton.current?.focus();
  };

  const {
    trip,
    currentUser,
    members,
    isAdmin,
    query,
    loading,
    error,
    addVirtualMemberDialog,
    addFriendsDialog,
    deleteDialog,
    regenerateDialog,
    removeMemberDialog,
    toggleAdminDialog,
    registerVirtualOpen,
    linkVirtualOpen,
    selectedVirtualMember,
    openVirtualConvert,
    closeVirtualConvert,
    switchToLink,
    switchToRegister,
    isDeleting,
    isRegenerating,
    isArchived,
    isArchiving,
    handleRegenerateShareCode,
    handleToggleArchive,
    handleDeleteTrip,
    handleRemoveMember,
    handleToggleAdmin,
    handleAddVirtualMember,
    handleAddFriends,
    handleCopyInviteLink,
    handleSaveCurrencySettings,
  } = useTripSettingsPage(tripId);

  if (loading) {
    return <TripSettingsSkeleton />;
  }

  if (query.isError || query.data === undefined) return <QueryStatus query={query} />;

  if (error) {
    return (
      <ErrorState
        message={error}
        onBack={() => router.push(`/trips/${tripId}`)}
        backText={tTrips('detail.backToTrip')}
      />
    );
  }

  if (!trip) return null;

  // 返回鍵由行程空間殼提供（「更多」頁返回行程空間）
  return (
    <div className={`${tripColumns.settings} py-4 [overflow-wrap:anywhere]`}>
      <QueryStatus query={query} />
      <h2 className="mb-6 text-lg font-semibold text-foreground">{tTrip('settings')}</h2>

      <div className="flex flex-col gap-8">
        {/* Desktop keeps the 4rem app bar even when the trip header scrolls away. */}
        <div
          id="members"
          className="scroll-mt-[calc(var(--trip-space-header-height,0px)+1rem)] md:scroll-mt-[calc(var(--trip-space-header-height,0px)+5rem)]"
        >
          <TripMembers
            inviteButtonRef={inviteButton}
            tripHashCode={trip.hash_code}
            inviteBy={trip.invite_by}
            members={members}
            currentUser={currentUser}
            isCurrentUserAdmin={isAdmin}
            onAddVirtualMember={() => addVirtualMemberDialog.openDialog()}
            onAddFriends={() => addFriendsDialog.openDialog()}
            onRemoveMember={(member) => removeMemberDialog.openDialog(member)}
            onToggleAdmin={(member) => toggleAdminDialog.openDialog(member)}
            onCopyInviteLink={handleCopyInviteLink}
            onVirtualMemberClick={openVirtualConvert}
          />
          <LeaveTrip key={trip.id} tripId={trip.id} members={members} isAdmin={isAdmin} />
        </div>

        {/* 幣別設定（常用幣別／自訂匯率／預設幣別；admin 可改） */}
        <TripCurrencySettings
          settings={trip.currency_settings}
          revision={trip.currency_revision}
          canEdit={isAdmin}
          onSave={handleSaveCurrencySettings}
        />

        {/* 封存（個別，全體成員可用） */}
        <TripArchive
          isArchived={isArchived}
          onToggle={handleToggleArchive}
          isToggling={isArchiving}
        />

        {/* 危险操作区 */}
        {isAdmin && (
          <TripDangerZone
            onDelete={() => deleteDialog.openDialog()}
            onRegenerate={() => regenerateDialog.openDialog()}
            isRegenerating={isRegenerating}
          />
        )}
      </div>

      {/* Dialogs */}
      <AddVirtualMemberDialog
        open={addVirtualMemberDialog.open}
        onCloseAutoFocus={restoreInviteFocus}
        existingNames={members.map((member) => member.display_name)}
        onClose={addVirtualMemberDialog.closeDialog}
        onSubmit={handleAddVirtualMember}
      />

      <AddFriendsToTripDialog
        onCloseAutoFocus={restoreInviteFocus}
        tripHashCode={trip.hash_code}
        inviteBy={trip.invite_by}
        open={addFriendsDialog.open}
        onClose={addFriendsDialog.closeDialog}
        existingMemberIds={members.map((m) => m.id)}
        onSubmit={handleAddFriends}
      />

      <RegenerateShareCodeDialog
        open={regenerateDialog.open}
        onClose={regenerateDialog.closeDialog}
        onConfirm={handleRegenerateShareCode}
        isRegenerating={isRegenerating}
      />

      <DeleteTripDialog
        open={deleteDialog.open}
        onClose={deleteDialog.closeDialog}
        onConfirm={handleDeleteTrip}
        tripName={trip.name}
        isDeleting={isDeleting}
      />

      <RemoveMemberDialog
        open={removeMemberDialog.open}
        onClose={removeMemberDialog.closeDialog}
        onConfirm={handleRemoveMember}
        member={removeMemberDialog.data}
      />

      <ToggleAdminDialog
        open={toggleAdminDialog.open}
        onClose={toggleAdminDialog.closeDialog}
        onConfirm={handleToggleAdmin}
        member={toggleAdminDialog.data}
      />

      <RegisterVirtualMemberDialog
        open={registerVirtualOpen}
        onClose={closeVirtualConvert}
        onSwitchToLink={switchToLink}
        virtualMember={selectedVirtualMember}
        tripId={tripId}
      />

      <LinkExistingMemberDialog
        open={linkVirtualOpen}
        onClose={closeVirtualConvert}
        onSwitchToRegister={switchToRegister}
        virtualMember={selectedVirtualMember}
        tripId={tripId}
      />
    </div>
  );
}
