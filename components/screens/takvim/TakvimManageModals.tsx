import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/AppButton';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { AppInput } from '@/components/ui/AppInput';
import { uiColors, uiFonts } from '@/constants/uiTheme';
import { formatShortCalendarDate } from '@/utils/calendar/dateUtils';
import type { IcsImportPlan } from '@/utils/calendar/ics';
import type { CalendarCollectionId, CustomEvent, EventNotification, EventReminder, FixedAnnualEvent } from '@/utils/calendar/types';
import type { EditableManagedSpecialEvent, RecurringSeriesActionScope } from './TakvimScreenModel';
import { styles } from './TakvimScreenStyles';
import { takvimColors } from './takvimTheme';

type FixedType = 'birthday' | 'myBirthday' | 'other';

export type AllDatesListItem =
  | {
    id: string;
    kind: 'custom';
    date: string;
    title: string;
    rawTitle: string;
    description?: string;
    time: string;
    allDay: boolean;
    endDate?: string;
    endTime: string;
    reminders?: EventReminder[];
    notifications?: EventNotification[];
    collectionId: CalendarCollectionId;
    event: CustomEvent;
  }
  | {
    id: string;
    kind: 'fixed';
    date: string;
    title: string;
    rawTitle: string;
    fixedMonth: string;
    fixedDay: string;
    fixedType: FixedType;
  };

type TakvimManageModalsProps = {
  tx: (tr: string, en: string) => string;
  language: 'tr' | 'en';
  calendarMutationPending: boolean;
  calendarMutationStatus: { type: 'success' | 'error'; message: string } | null;
  // Fixed annual dates
  manageFixedEventsModalVisible: boolean;
  setManageFixedEventsModalVisible: (value: boolean) => void;
  addFixedEventModalVisible: boolean;
  setAddFixedEventModalVisible: (value: boolean) => void;
  fixedAnnualEvents: FixedAnnualEvent[];
  openFixedEventComposer: (type: FixedType) => void;
  handleEditFixedAnnualEvent: (event: FixedAnnualEvent) => void;
  handleDeleteFixedAnnualEvent: (id: string, options?: { confirm?: boolean }) => void;
  handleAddFixedAnnualEvent: () => void;
  tempFixedEventType: FixedType;
  tempFixedEventTitle: string;
  setTempFixedEventTitle: (value: string) => void;
  tempFixedEventDay: string;
  setTempFixedEventDay: (value: string) => void;
  tempFixedEventMonth: string;
  setTempFixedEventMonth: (value: string) => void;
  editingFixedEventId: string | null;
  // My dates + special days
  datesArchiveModalVisible: boolean;
  setDatesArchiveModalVisible: (value: boolean) => void;
  allDatesList: AllDatesListItem[];
  handleDeleteEvent: (id: string, options?: { confirm?: boolean }) => void;
  onEditCustomEvent: (event: CustomEvent) => void;
  getFixedEventTypeLabel: (type?: FixedType) => string;
  getCollectionLabel: (collectionId?: CalendarCollectionId) => string;
  formatNotificationSummary: (notifications?: EventNotification[]) => string;
  formatReminderSummary: (reminders?: EventReminder[]) => string;
  specialManagerOpen: boolean;
  setSpecialManagerOpen: (value: boolean) => void;
  startNewSpecialEvent: () => void;
  startEditSpecialEvent: (event: EditableManagedSpecialEvent) => void;
  handleSaveSpecialEvent: () => void;
  handleDeleteSpecialEvent: (sourceId: string) => void;
  specialEditSource: 'Özel Gün' | 'Hafta';
  setSpecialEditSource: (value: 'Özel Gün' | 'Hafta') => void;
  specialEditTitle: string;
  setSpecialEditTitle: (value: string) => void;
  specialEditDateInput: string;
  setSpecialEditDateInput: (value: string) => void;
  specialEditEndDateInput: string;
  setSpecialEditEndDateInput: (value: string) => void;
  specialEditSourceId: string | null;
  specialManagerEvents: EditableManagedSpecialEvent[];
  expandedSpecialManager: boolean;
  setExpandedSpecialManager: React.Dispatch<React.SetStateAction<boolean>>;
  // Recurring series dialog
  seriesActionState: { mode: 'edit' | 'delete'; eventId: string; occurrenceDate: string } | null;
  closeSeriesActionDialog: () => void;
  handleRecurringSeriesScope: (scope: RecurringSeriesActionScope) => void;
  // .ics import preview
  icsImportPreview: { plan: IcsImportPlan; fileName: string } | null;
  setIcsImportPreview: (value: null) => void;
  handleConfirmIcsImport: () => void;
};

export function TakvimManageModals(props: TakvimManageModalsProps) {
  const {
    tx, language, calendarMutationPending, calendarMutationStatus,
    manageFixedEventsModalVisible, setManageFixedEventsModalVisible, addFixedEventModalVisible, setAddFixedEventModalVisible,
    fixedAnnualEvents, openFixedEventComposer, handleEditFixedAnnualEvent, handleDeleteFixedAnnualEvent, handleAddFixedAnnualEvent,
    tempFixedEventType, tempFixedEventTitle, setTempFixedEventTitle, tempFixedEventDay, setTempFixedEventDay, tempFixedEventMonth,
    setTempFixedEventMonth, editingFixedEventId,
    datesArchiveModalVisible, setDatesArchiveModalVisible, allDatesList, handleDeleteEvent, onEditCustomEvent,
    getFixedEventTypeLabel, getCollectionLabel, formatNotificationSummary, formatReminderSummary,
    specialManagerOpen, setSpecialManagerOpen, startNewSpecialEvent, startEditSpecialEvent, handleSaveSpecialEvent, handleDeleteSpecialEvent,
    specialEditSource, setSpecialEditSource, specialEditTitle, setSpecialEditTitle, specialEditDateInput, setSpecialEditDateInput,
    specialEditEndDateInput, setSpecialEditEndDateInput, specialEditSourceId, specialManagerEvents, expandedSpecialManager, setExpandedSpecialManager,
    seriesActionState, closeSeriesActionDialog, handleRecurringSeriesScope,
    icsImportPreview, setIcsImportPreview, handleConfirmIcsImport,
  } = props;

  const fixedModalTitle = editingFixedEventId
    ? tx('Sabit tarihi düzenle', 'Edit fixed date')
    : tempFixedEventType === 'birthday'
      ? `🎂 ${tx('Doğum Günü Ekle', 'Add Birthday')}`
      : tempFixedEventType === 'myBirthday'
        ? `🎂 ${tx('Kendi Doğum Günüm', 'My Birthday')}`
        : tx('Yeni Yıllık Tarih Ekle', 'Add New Annual Date');

  const plan = icsImportPreview?.plan;
  const importTotal = plan ? plan.newEvents.length + plan.newFixedEvents.length : 0;

  return (
    <>
      <Modal animationType="fade" transparent visible={manageFixedEventsModalVisible} onRequestClose={() => setManageFixedEventsModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modernModalView}>
            <View style={styles.modalHeader}>
              <Text style={styles.modernModalTitle} accessibilityRole="header">{tx('Yıllık Sabit Tarihler', 'Fixed Annual Dates')}</Text>
              <AppIconButton
                onPress={() => setManageFixedEventsModalVisible(false)}
                accessibilityLabel={tx('Kapat', 'Close')}
                icon={<Ionicons name="close-circle" size={26} color={uiColors.textMuted} />}
              />
            </View>
            <Text style={styles.modalSubTitle}>{tx('Her yıl tekrarlanan özel günlerinizi buradan yönetebilirsiniz. 29 Şubat, artık olmayan yıllarda 28 Şubat\'ta görünür.', 'Manage your yearly recurring days here. 29 February shows on 28 February in non-leap years.')}</Text>

            <AppButton
              title={tx('Yeni Sabit Gün Ekle', 'Add New Fixed Date')}
              variant="secondary"
              onPress={() => openFixedEventComposer('other')}
              style={styles.modernActionButton}
              leftIcon={<Ionicons name="add" size={22} color={uiColors.success} />}
              rightIcon={<Ionicons name="chevron-forward" size={20} color={uiColors.textMuted} />}
            />
            <AppButton
              title={tx('Doğum Günü Ekle', 'Add Birthday')}
              variant="secondary"
              style={styles.modernActionButton}
              onPress={() => openFixedEventComposer('birthday')}
              leftIcon={<Ionicons name="gift" size={22} color="#FFD700" />}
              rightIcon={<Ionicons name="chevron-forward" size={20} color={uiColors.textMuted} />}
            />
            <AppButton
              title={tx('Kendi Doğum Günüm', 'My Birthday')}
              variant="secondary"
              style={styles.modernActionButton}
              onPress={() => openFixedEventComposer('myBirthday')}
              leftIcon={<Ionicons name="person" size={22} color="#FF69B4" />}
              rightIcon={<Ionicons name="chevron-forward" size={20} color={uiColors.textMuted} />}
            />

            <Text style={styles.sectionHeader}>{tx('Kayıtlı Tarihler', 'Saved Dates')}</Text>
            <FlatList
              data={fixedAnnualEvents}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => (
                <View style={styles.modernListItem}>
                  <View style={localStyles.fixedRowMain}>
                    <View style={[
                      styles.dateBadge,
                      item.type === 'birthday' && { backgroundColor: '#FFD700' },
                      item.type === 'myBirthday' && { backgroundColor: '#FF69B4' },
                    ]}>
                      <Text style={[styles.dateBadgeDay, (item.type === 'birthday' || item.type === 'myBirthday') && { color: '#000' }]}>{item.day}</Text>
                      <Text style={[styles.dateBadgeMonth, (item.type === 'birthday' || item.type === 'myBirthday') && { color: '#333' }]}>{item.month}</Text>
                    </View>
                    <Text style={[styles.modernListItemText, localStyles.flex1]} numberOfLines={1} ellipsizeMode="tail">
                      {item.type === 'birthday' || item.type === 'myBirthday' ? '🎂 ' : ''}{item.type === 'myBirthday' ? tx('Benim Doğum Günüm', 'My Birthday') : item.title}
                    </Text>
                  </View>
                  <View style={localStyles.rowActions}>
                    <AppIconButton
                      onPress={() => handleEditFixedAnnualEvent(item)}
                      accessibilityLabel={tx('Sabit tarihi düzenle', 'Edit fixed date')}
                      icon={<Ionicons name="pencil-outline" size={20} color={'#F7C77A'} />}
                    />
                    <AppIconButton
                      onPress={() => handleDeleteFixedAnnualEvent(item.id, { confirm: true })}
                      accessibilityLabel={tx('Sabit tarihi sil', 'Delete fixed date')}
                      icon={<Ionicons name="trash-outline" size={20} color={uiColors.danger} />}
                    />
                  </View>
                </View>
              )}
              ListEmptyComponent={(
                <View style={styles.emptyStateContainer}>
                  <Ionicons name="calendar-outline" size={40} color={uiColors.textMuted} />
                  <Text style={styles.emptyStateText}>{tx('Henüz eklenmiş sabit gün yok.', 'No fixed annual dates yet.')}</Text>
                </View>
              )}
              style={localStyles.fixedList}
              contentContainerStyle={localStyles.fixedListContent}
            />
          </View>
        </View>
      </Modal>

      <Modal animationType="fade" transparent visible={datesArchiveModalVisible} onRequestClose={() => setDatesArchiveModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modernModalView}>
            <View style={styles.modalHeader}>
              <Text style={styles.modernModalTitle} accessibilityRole="header">{tx('Tarihlerim', 'My Dates')}</Text>
              <AppIconButton
                onPress={() => setDatesArchiveModalVisible(false)}
                accessibilityLabel={tx('Kapat', 'Close')}
                icon={<Ionicons name="close-circle" size={26} color={uiColors.textMuted} />}
              />
            </View>
            <Text style={styles.modalSubTitle}>{tx('Özel günlerinizi ve etkinlik kayıtlarınızı buradan yönetebilirsiniz.', 'Manage your saved dates and events from here.')}</Text>

            <ScrollView
              style={localStyles.archiveScroll}
              contentContainerStyle={localStyles.archiveScrollContent}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
            >
              <View style={localStyles.specialCard}>
                <View style={localStyles.specialHeaderRow}>
                  <View style={localStyles.flex1}>
                    <Text style={localStyles.specialTitle}>{tx('Özel Gün ve Haftalar', 'Special Days and Weeks')}</Text>
                    <Text style={localStyles.specialSubtitle}>{tx('Gömülü listeyi buradan yönet.', 'Manage the built-in list here.')}</Text>
                  </View>
                  <AppButton
                    title={specialManagerOpen ? tx('Kapat', 'Close') : tx('Yönet', 'Manage')}
                    size="sm"
                    variant="secondary"
                    onPress={() => {
                      if (specialManagerOpen) {
                        setSpecialManagerOpen(false);
                        return;
                      }
                      startNewSpecialEvent();
                    }}
                    style={localStyles.manageButton}
                  />
                </View>
                {specialManagerOpen ? (
                  <View style={localStyles.specialBody}>
                    {calendarMutationStatus ? (
                      <Text style={[localStyles.statusText, calendarMutationStatus.type === 'error' && localStyles.statusTextError]} accessibilityLiveRegion="polite">
                        {calendarMutationStatus.message}
                      </Text>
                    ) : null}
                    <View style={localStyles.sourceRow}>
                      {(['Özel Gün', 'Hafta'] as const).map((source) => (
                        <Pressable
                          key={source}
                          onPress={() => setSpecialEditSource(source)}
                          style={({ pressed }) => [[localStyles.sourceChip, specialEditSource === source && localStyles.sourceChipActive], pressed ? { opacity: 0.7 } : null]}
                          accessibilityRole="button"
                          accessibilityState={{ selected: specialEditSource === source }}
                        >
                          <Text style={localStyles.sourceChipText}>{source === 'Hafta' ? tx('Hafta', 'Week') : tx('Özel Gün', 'Special day')}</Text>
                        </Pressable>
                      ))}
                    </View>
                    <AppInput style={styles.modalInput} placeholder={tx('Başlık', 'Title')} value={specialEditTitle} onChangeText={setSpecialEditTitle} />
                    <View style={localStyles.sourceRow}>
                      <AppInput style={[styles.modalInput, localStyles.flex1]} placeholder={tx('Başlangıç gg.aa', 'Start dd.mm')} value={specialEditDateInput} onChangeText={setSpecialEditDateInput} keyboardType="number-pad" maxLength={5} />
                      <AppInput style={[styles.modalInput, localStyles.flex1]} placeholder={tx('Bitiş', 'End')} value={specialEditEndDateInput} onChangeText={setSpecialEditEndDateInput} keyboardType="number-pad" maxLength={5} />
                    </View>
                    <View style={localStyles.sourceRow}>
                      <AppButton title={specialEditSourceId ? tx('Güncelle', 'Update') : tx('Yeni ekle', 'Add new')} size="sm" onPress={handleSaveSpecialEvent} style={localStyles.flex1} loading={calendarMutationPending} />
                      <AppButton title={tx('Yeni kayıt', 'New')} size="sm" variant="secondary" onPress={startNewSpecialEvent} style={localStyles.flex1} />
                      {specialEditSourceId ? (
                        <AppButton title={tx('Sil', 'Delete')} size="sm" variant="danger" onPress={() => handleDeleteSpecialEvent(specialEditSourceId)} style={localStyles.flex1} />
                      ) : null}
                    </View>
                    <View style={localStyles.specialList}>
                      {(expandedSpecialManager ? specialManagerEvents : specialManagerEvents.slice(0, 8)).map((event) => (
                        <Pressable
                          key={`special-manager-${event.sourceId}`}
                          onPress={() => startEditSpecialEvent(event)}
                          style={({ pressed }) => [[localStyles.specialItem, specialEditSourceId === event.sourceId && localStyles.specialItemActive], pressed ? { opacity: 0.7 } : null]}
                          accessibilityRole="button"
                          accessibilityLabel={`${event.title}, ${formatShortCalendarDate(event.date, language)}`}
                        >
                          <View style={localStyles.specialItemRow}>
                            <View style={localStyles.flex1}>
                              <Text style={localStyles.specialItemTitle} numberOfLines={1}>{event.title}</Text>
                              <Text style={localStyles.specialItemDate}>
                                {event.endDate ? `${formatShortCalendarDate(event.date, language)} - ${formatShortCalendarDate(event.endDate, language)}` : formatShortCalendarDate(event.date, language)}
                              </Text>
                            </View>
                            <Text style={[localStyles.specialItemSource, { color: event.source === 'Hafta' ? '#7EE7D7' : '#FFB6DA' }]}>
                              {event.source === 'Hafta' ? tx('Hafta', 'Week') : tx('Özel Gün', 'Special day')}
                            </Text>
                          </View>
                        </Pressable>
                      ))}
                      {specialManagerEvents.length > 8 ? (
                        <AppButton
                          title={expandedSpecialManager ? tx('Listeyi kısalt', 'Show less') : tx(`${specialManagerEvents.length - 8} kayıt daha göster`, `Show ${specialManagerEvents.length - 8} more`)}
                          size="sm"
                          variant="secondary"
                          onPress={() => setExpandedSpecialManager((prev) => !prev)}
                        />
                      ) : null}
                    </View>
                  </View>
                ) : null}
              </View>

              {allDatesList.length > 0 ? (
                <View style={localStyles.archiveList}>
                  {allDatesList.map((event) => (
                    <View key={`${event.kind}-${event.id}`} style={styles.archiveRow}>
                      <View style={styles.archiveRowMain}>
                        <Text style={styles.archiveDate}>
                          {event.kind === 'fixed'
                            ? tx(`Her yıl ${event.fixedDay}.${event.fixedMonth}`, `Every year ${event.fixedDay}.${event.fixedMonth}`)
                            : formatShortCalendarDate(event.date, language)}
                        </Text>
                        <Text style={styles.archiveTitleText} numberOfLines={2}>{event.title}</Text>
                        {event.kind === 'custom' && event.description ? <Text style={styles.archiveMeta}>{event.description}</Text> : null}
                        <Text style={styles.archiveMeta}>
                          {event.kind === 'fixed'
                            ? getFixedEventTypeLabel(event.fixedType)
                            : [
                              event.allDay ? tx('Tüm gün', 'All day') : (event.time || tx('Saat belirtilmedi', 'Time not set')),
                              event.endTime ? `→ ${event.endTime}` : '',
                              event.endDate ? formatShortCalendarDate(event.endDate, language) : '',
                              event.event.recurrence?.label || '',
                              `${tx('Kategori', 'Collection')}: ${getCollectionLabel(event.collectionId)}`,
                              event.notifications?.length
                                ? `${tx('Hatırlatma', 'Reminder')}: ${formatNotificationSummary(event.notifications)}`
                                : !Array.isArray(event.notifications) && event.reminders?.length
                                  ? `${tx('Hatırlatma', 'Reminder')}: ${formatReminderSummary(event.reminders)}`
                                  : tx('Hatırlatıcı yok', 'No reminder'),
                            ].filter(Boolean).join(' • ')}
                        </Text>
                      </View>
                      <View style={styles.archiveActions}>
                        {event.kind === 'custom' ? (
                          <>
                            <AppIconButton
                              onPress={() => {
                                setDatesArchiveModalVisible(false);
                                onEditCustomEvent(event.event);
                              }}
                              accessibilityLabel={tx('Etkinliği düzenle', 'Edit event')}
                              icon={<Ionicons name="pencil-outline" size={20} color={'#F7C77A'} />}
                            />
                            <AppIconButton onPress={() => handleDeleteEvent(event.id, { confirm: true })} accessibilityLabel={tx('Etkinliği sil', 'Delete event')} icon={<Ionicons name="trash-outline" size={20} color={uiColors.danger} />} />
                          </>
                        ) : (
                          <>
                            <AppIconButton
                              onPress={() => {
                                setDatesArchiveModalVisible(false);
                                // The stored title (never the "Benim Doğum Günüm" display label).
                                handleEditFixedAnnualEvent({ id: event.id, title: event.rawTitle, month: event.fixedMonth, day: event.fixedDay, type: event.fixedType });
                              }}
                              accessibilityLabel={tx('Sabit tarihi düzenle', 'Edit fixed date')}
                              icon={<Ionicons name="pencil-outline" size={20} color={'#F7C77A'} />}
                            />
                            <AppIconButton onPress={() => handleDeleteFixedAnnualEvent(event.id, { confirm: true })} accessibilityLabel={tx('Sabit tarihi sil', 'Delete fixed date')} icon={<Ionicons name="trash-outline" size={20} color={uiColors.danger} />} />
                          </>
                        )}
                      </View>
                    </View>
                  ))}
                </View>
              ) : (
                <View style={styles.emptyStateContainer}>
                  <Ionicons name="albums-outline" size={38} color={uiColors.textMuted} />
                  <Text style={styles.emptyStateText}>{tx('Henüz kayıtlı tarih yok.', 'No saved dates yet.')}</Text>
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal animationType="slide" transparent visible={addFixedEventModalVisible} onRequestClose={() => setAddFixedEventModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modernModalView}>
            <View style={styles.modalHeader}>
              <Text style={styles.modernModalTitle} accessibilityRole="header">{fixedModalTitle}</Text>
              <AppIconButton
                onPress={() => setAddFixedEventModalVisible(false)}
                accessibilityLabel={tx('Kapat', 'Close')}
                icon={<Ionicons name="close-circle" size={26} color={uiColors.textMuted} />}
              />
            </View>

            <Text style={styles.inputLabel}>
              {tempFixedEventType === 'birthday' ? tx('Kimin Doğum Günü?', 'Whose Birthday?')
                : tempFixedEventType === 'myBirthday' ? tx('Başlık (İsterseniz Değiştirin)', 'Title (Optional to change)') : tx('Başlık', 'Title')}
            </Text>
            <AppInput
              style={styles.modernInput}
              placeholder={
                tempFixedEventType === 'birthday' ? tx('İsim Giriniz (Örn: Ahmet)', 'Enter name (e.g. Ahmet)')
                  : tempFixedEventType === 'myBirthday' ? tx('Doğum Günüm', 'My Birthday') : tx('Başlık Giriniz (Örn: Yıldönümü)', 'Enter title (e.g. Anniversary)')
              }
              value={tempFixedEventTitle}
              onChangeText={setTempFixedEventTitle}
            />

            <Text style={styles.inputLabel}>{tx('Tarih (gün / ay)', 'Date (day / month)')}</Text>
            <View style={styles.dateInputRow}>
              <View style={styles.dateInputContainer}>
                <AppInput style={[styles.modernInput, localStyles.centerText]} placeholder={tx('Gün', 'Day')} keyboardType="number-pad" value={tempFixedEventDay} onChangeText={setTempFixedEventDay} maxLength={2} accessibilityLabel={tx('Gün', 'Day')} />
              </View>
              <Text style={localStyles.dateSlash}>/</Text>
              <View style={styles.dateInputContainer}>
                <AppInput style={[styles.modernInput, localStyles.centerText]} placeholder={tx('Ay', 'Month')} keyboardType="number-pad" value={tempFixedEventMonth} onChangeText={setTempFixedEventMonth} maxLength={2} accessibilityLabel={tx('Ay', 'Month')} />
              </View>
            </View>

            <AppButton title={tx('Kaydet', 'Save')} style={[styles.modernButton, localStyles.saveTop]} onPress={handleAddFixedAnnualEvent} loading={calendarMutationPending} />
          </View>
        </View>
      </Modal>

      <Modal animationType="fade" transparent visible={Boolean(seriesActionState)} onRequestClose={closeSeriesActionDialog}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalView}>
            <Text style={styles.modalTitle} accessibilityRole="header">
              {seriesActionState?.mode === 'delete'
                ? tx('Yinelenen etkinliği sil', 'Delete recurring event')
                : tx('Yinelenen etkinliği düzenle', 'Edit recurring event')}
            </Text>
            <Text style={localStyles.seriesHint}>
              {seriesActionState ? formatShortCalendarDate(seriesActionState.occurrenceDate, language) : ''}
            </Text>
            <View style={localStyles.seriesOptions}>
              {([
                { scope: 'single' as const, icon: 'today-outline' as const, label: seriesActionState?.mode === 'delete' ? tx('Sadece bu tarihi sil', 'Delete only this date') : tx('Sadece bu tarihi düzenle', 'Edit only this date') },
                { scope: 'following' as const, icon: 'play-forward-outline' as const, label: tx('Bu ve sonraki tarihler', 'This and following') },
                { scope: 'all' as const, icon: 'albums-outline' as const, label: tx('Tüm seri', 'Entire series') },
              ]).map((option) => (
                <Pressable
                  key={option.scope}
                  onPress={() => handleRecurringSeriesScope(option.scope)}
                  disabled={calendarMutationPending}
                  style={({ pressed }) => [localStyles.seriesOption, pressed && localStyles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel={option.label}
                >
                  <Ionicons name={option.icon} size={20} color={seriesActionState?.mode === 'delete' ? uiColors.danger : takvimColors.accent} />
                  <Text style={localStyles.seriesOptionText}>{option.label}</Text>
                </Pressable>
              ))}
            </View>
            {seriesActionState?.mode === 'delete' ? (
              <Text style={localStyles.seriesFootnote}>{tx('Silinenler Arşiv\'e eklenir ve hemen geri alınabilir.', 'Deleted items go to the Archive and can be undone right away.')}</Text>
            ) : null}
            <View style={styles.modalButtonContainer}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" style={styles.modalButtonHalf} onPress={closeSeriesActionDialog} />
            </View>
          </View>
        </View>
      </Modal>

      <Modal animationType="fade" transparent visible={Boolean(icsImportPreview)} onRequestClose={() => setIcsImportPreview(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalView}>
            <Text style={styles.modalTitle} accessibilityRole="header">{tx('Takvim içe aktarma', 'Import calendar')}</Text>
            <Text style={localStyles.seriesHint} numberOfLines={1}>{icsImportPreview?.fileName || ''}</Text>
            {plan ? (
              <View style={localStyles.importStats}>
                <Text style={localStyles.importStat}>{tx(`Yeni etkinlik: ${plan.newEvents.length}`, `New events: ${plan.newEvents.length}`)}</Text>
                <Text style={localStyles.importStat}>{tx(`Yeni sabit tarih: ${plan.newFixedEvents.length}`, `New fixed dates: ${plan.newFixedEvents.length}`)}</Text>
                <Text style={localStyles.importStatMuted}>{tx(`Zaten var (atlanacak): ${plan.duplicateCount}`, `Already present (skipped): ${plan.duplicateCount}`)}</Text>
                {plan.skippedCount ? (
                  <Text style={localStyles.importStatMuted}>{tx(`Okunamayan kayıt: ${plan.skippedCount}`, `Unreadable entries: ${plan.skippedCount}`)}</Text>
                ) : null}
                {plan.newEvents.slice(0, 5).map((event) => (
                  <Text key={`preview-${event.id}`} style={localStyles.importPreviewItem} numberOfLines={1}>
                    {`• ${formatShortCalendarDate(event.date, language)} ${event.allDay ? '' : event.time || ''} ${event.title}`}
                  </Text>
                ))}
                {plan.newEvents.length > 5 ? (
                  <Text style={localStyles.importStatMuted}>{tx(`ve ${plan.newEvents.length - 5} etkinlik daha`, `and ${plan.newEvents.length - 5} more`)}</Text>
                ) : null}
              </View>
            ) : null}
            <View style={styles.modalButtonContainer}>
              <AppButton title={tx('Vazgeç', 'Cancel')} variant="secondary" style={styles.modalButtonHalf} onPress={() => setIcsImportPreview(null)} />
              <AppButton
                title={importTotal ? tx(`İçe aktar (${importTotal})`, `Import (${importTotal})`) : tx('Eklenecek yok', 'Nothing to add')}
                style={styles.modalButtonHalf}
                onPress={handleConfirmIcsImport}
                disabled={!importTotal}
                loading={calendarMutationPending}
              />
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const localStyles = StyleSheet.create({
  flex1: { flex: 1 },
  pressed: { opacity: 0.7 },
  fixedRowMain: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  rowActions: { flexDirection: 'row', marginLeft: 6 },
  fixedList: { maxHeight: 300, width: '100%', marginTop: 10 },
  fixedListContent: { paddingBottom: 20 },
  archiveScroll: { width: '100%', maxHeight: '82%' },
  archiveScrollContent: { paddingBottom: 22 },
  archiveList: { width: '100%', marginTop: 8, gap: 8 },
  specialCard: {
    width: '100%',
    borderWidth: 1,
    borderColor: uiColors.border,
    borderRadius: 16,
    padding: 12,
    backgroundColor: uiColors.surface,
    marginTop: 10,
    marginBottom: 12,
  },
  specialHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  specialTitle: { color: uiColors.textPrimary, fontSize: 16, fontFamily: uiFonts.extrabold },
  specialSubtitle: { color: uiColors.textMuted, fontSize: 12, marginTop: 4 },
  manageButton: { minWidth: 86 },
  specialBody: { marginTop: 12 },
  statusText: { color: '#B8F5D0', fontSize: 13, fontFamily: uiFonts.bold, marginBottom: 8 },
  statusTextError: { color: '#FFD5D8' },
  sourceRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  sourceChip: {
    flex: 1,
    borderRadius: 12,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: uiColors.border,
    backgroundColor: uiColors.surfaceSecondary,
  },
  sourceChipActive: { borderColor: 'rgba(242, 169, 59, 0.45)', backgroundColor: uiColors.primarySoft },
  sourceChipText: { color: uiColors.textPrimary, fontFamily: uiFonts.bold },
  specialList: { marginTop: 12, gap: 8 },
  specialItem: { borderWidth: 1, borderColor: uiColors.border, backgroundColor: uiColors.surfaceSecondary, borderRadius: 12, padding: 10 },
  specialItemActive: { borderColor: 'rgba(242, 169, 59, 0.45)', backgroundColor: uiColors.primarySoft },
  specialItemRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  specialItemTitle: { color: uiColors.textPrimary, fontFamily: uiFonts.extrabold },
  specialItemDate: { color: uiColors.textMuted, fontSize: 12, marginTop: 3 },
  specialItemSource: { fontSize: 12, fontFamily: uiFonts.extrabold },
  centerText: { textAlign: 'center' },
  dateSlash: { color: uiColors.textMuted, fontSize: 20, marginHorizontal: 10 },
  saveTop: { marginTop: 20 },
  seriesHint: { color: takvimColors.textMuted, fontSize: 13, textAlign: 'center', marginBottom: 12 },
  seriesOptions: { gap: 8 },
  seriesOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 52,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: takvimColors.chipBorder,
    backgroundColor: takvimColors.chip,
  },
  seriesOptionText: { flex: 1, color: takvimColors.textPrimary, fontSize: 15, fontFamily: uiFonts.semibold },
  seriesFootnote: { color: takvimColors.textMuted, fontSize: 12, marginTop: 10 },
  importStats: { gap: 6, marginBottom: 6 },
  importStat: { color: takvimColors.textPrimary, fontSize: 15, fontFamily: uiFonts.bold },
  importStatMuted: { color: takvimColors.textMuted, fontSize: 13 },
  importPreviewItem: { color: takvimColors.chipText, fontSize: 13 },
});
