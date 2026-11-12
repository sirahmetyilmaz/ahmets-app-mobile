import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import ReanimatedSwipeable, { SwipeDirection, type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';

import { styles } from '@/components/screens/home/HomeScreenStyles';
import { HText } from '@/components/screens/home/HomeText';
import { homeColors } from '@/components/screens/home/homeTheme';
import {
  CHECKLIST_SCOPES,
  formatChecklistDuration,
  formatChecklistHistoryTime,
  formatChecklistRemainingTime,
  getChecklistCategoryTone,
  getChecklistScopeLabel,
  isChecklistItemDeferred,
  isChecklistItemTodayActive,
  isChecklistItemOverdue,
  matchesChecklistScope,
  normalizeChecklistCategory,
  type ChecklistScope,
  type WeeklyChecklistItem,
} from '@/components/screens/home/HomeScreenModel';
import { AppCard } from '@/components/ui/AppCard';
import { haptic } from '@/utils/haptics';

type TranslateFn = (tr: string, en: string) => string;

type Props = {
  items: WeeklyChecklistItem[];
  language: 'tr' | 'en';
  tx: TranslateFn;
  scope: ChecklistScope;
  isExpanded: boolean;
  historyCollapsed: boolean;
  onScopeChange: (scope: ChecklistScope) => void;
  onToggleExpanded: () => void;
  onToggleHistory: () => void;
  onToggleDone: (id: string) => void;
  onSwipeComplete: (id: string) => void;
  onToggleToday: (id: string) => void;
  onDefer: (id: string) => void;
  onDelete: (id: string) => void;
  onEdit: (item: WeeklyChecklistItem) => void;
  onMove: (id: string, neighborId: string) => void;
  onDeleteCategory: (category: string) => void;
  onArchiveCompleted: () => void;
  /** Items ticked on this visit (UI only): kept visible, struck through, in the lists they were in. */
  lingeringDone?: Record<string, { focus: boolean; overdue: boolean }>;
};

const COLLAPSED_PREVIEW_COUNT = 4;

type RowProps = {
  item: WeeklyChecklistItem;
  language: 'tr' | 'en';
  tx: TranslateFn;
  sortMode: boolean;
  upNeighborId: string | null;
  downNeighborId: string | null;
  onToggleDone: (id: string) => void;
  onSwipeComplete: (id: string) => void;
  onToggleToday: (id: string) => void;
  onDefer: (id: string) => void;
  onDelete: (id: string) => void;
  onEdit: (item: WeeklyChecklistItem) => void;
  onLongPress: (item: WeeklyChecklistItem) => void;
  onMove: (id: string, neighborId: string) => void;
};

const SwipeActionButton = ({
  icon,
  label,
  color,
  backgroundColor,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  color: string;
  backgroundColor: string;
  onPress: () => void;
}) => (
  <Pressable style={[styles.swipeAction, { backgroundColor }]} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}>
    <Ionicons name={icon} size={20} color={color} />
    <HText style={[styles.swipeActionText, { color }]} numberOfLines={1}>{label}</HText>
  </Pressable>
);

export const ChecklistRow = React.memo(function ChecklistRow({
  item,
  language,
  tx,
  sortMode,
  upNeighborId,
  downNeighborId,
  onToggleDone,
  onSwipeComplete,
  onToggleToday,
  onDefer,
  onDelete,
  onLongPress,
  onMove,
}: RowProps) {
  const swipeRef = useRef<SwipeableMethods>(null);
  const overdue = isChecklistItemOverdue(item);
  const deferred = isChecklistItemDeferred(item);
  const categoryTone = item.category ? getChecklistCategoryTone(item.category) : null;
  const todayActive = isChecklistItemTodayActive(item);

  const closeThen = (action: () => void) => {
    swipeRef.current?.close();
    action();
  };

  const metaParts: { key: string; text: string; color: string }[] = [];
  if (item.category && categoryTone) metaParts.push({ key: 'category', text: item.category, color: categoryTone.textColor });
  if (item.done) {
    if (item.completedAt) metaParts.push({ key: 'done', text: formatChecklistHistoryTime(item.completedAt, language), color: homeColors.textMuted });
  } else {
    if (item.durationMinutes) {
      metaParts.push({
        key: 'remaining',
        text: formatChecklistRemainingTime(item, language) || formatChecklistDuration(item.durationMinutes, language),
        color: overdue ? homeColors.danger : homeColors.accentMuted,
      });
    }
    if (item.focusToday) metaParts.push({ key: 'today', text: tx('Bugün', 'Today'), color: homeColors.warningText });
    if (deferred) metaParts.push({ key: 'deferred', text: tx('Yarına taşındı', 'Moved to tomorrow'), color: homeColors.accentMuted });
  }

  const renderLeftActions = () => (
    <View style={[styles.swipeCompletePanel]}>
      <Ionicons name="checkmark-circle" size={22} color={homeColors.textPrimary} />
      <HText style={styles.swipeCompleteText}>{tx('Tamamla', 'Complete')}</HText>
    </View>
  );

  const renderRightActions = () => (
    <View style={styles.swipeActionsRow}>
      {item.done ? (
        <SwipeActionButton
          icon="arrow-undo-outline"
          label={tx('Geri al', 'Undo')}
          color={homeColors.chipActiveText}
          backgroundColor={homeColors.chipActive}
          onPress={() => closeThen(() => onToggleDone(item.id))}
        />
      ) : (
        <>
          <SwipeActionButton
            icon={todayActive ? 'return-up-back-outline' : 'sunny-outline'}
            label={todayActive ? tx('Geri al', 'Undo') : tx('Bugün', 'Today')}
            color={homeColors.warningText}
            backgroundColor={homeColors.warningSoft}
            onPress={() => closeThen(() => onToggleToday(item.id))}
          />
          <SwipeActionButton
            icon={deferred ? 'return-up-back-outline' : 'arrow-redo-outline'}
            label={deferred ? tx('Geri al', 'Undo') : tx('Ertele', 'Defer')}
            color={homeColors.chipActiveText}
            backgroundColor={homeColors.chipActive}
            onPress={() => closeThen(() => onDefer(item.id))}
          />
        </>
      )}
      <SwipeActionButton
        icon="trash-outline"
        label={tx('Sil', 'Delete')}
        color={homeColors.dangerText}
        backgroundColor={homeColors.dangerSoft}
        onPress={() => closeThen(() => onDelete(item.id))}
      />
    </View>
  );

  const handleSwipeOpen = (direction: SwipeDirection) => {
    // RIGHT = the row was swiped to the right, revealing the left (complete) panel.
    if (direction !== SwipeDirection.RIGHT || item.done) return;
    swipeRef.current?.close();
    onSwipeComplete(item.id);
  };

  return (
    <ReanimatedSwipeable
      ref={swipeRef}
      enabled={!sortMode}
      friction={2}
      leftThreshold={72}
      rightThreshold={48}
      overshootLeft={false}
      overshootRight={false}
      renderLeftActions={item.done ? undefined : renderLeftActions}
      renderRightActions={renderRightActions}
      onSwipeableOpen={handleSwipeOpen}
      containerStyle={styles.swipeContainer}
    >
      <View style={[styles.checkRow, overdue ? styles.checkRowOverdue : null]}>
        {sortMode && !item.done && (upNeighborId || downNeighborId) ? (
          <View style={styles.moveColumn}>
            <Pressable
              onPress={() => { if (upNeighborId) onMove(item.id, upNeighborId); }}
              disabled={!upNeighborId}
              style={({ pressed }) => [[styles.moveButton, !upNeighborId ? styles.moveButtonDisabled : null], pressed ? { opacity: 0.7 } : null]}
              accessibilityRole="button"
              accessibilityLabel={tx('Yukarı taşı', 'Move up')}
              accessibilityState={{ disabled: !upNeighborId }}
            >
              <Ionicons name="chevron-up" size={18} color={upNeighborId ? homeColors.accent : homeColors.textMuted} />
            </Pressable>
            <Pressable
              onPress={() => { if (downNeighborId) onMove(item.id, downNeighborId); }}
              disabled={!downNeighborId}
              style={({ pressed }) => [[styles.moveButton, !downNeighborId ? styles.moveButtonDisabled : null], pressed ? { opacity: 0.7 } : null]}
              accessibilityRole="button"
              accessibilityLabel={tx('Aşağı taşı', 'Move down')}
              accessibilityState={{ disabled: !downNeighborId }}
            >
              <Ionicons name="chevron-down" size={18} color={downNeighborId ? homeColors.accent : homeColors.textMuted} />
            </Pressable>
          </View>
        ) : null}
        <Pressable
          style={({ pressed }) => [styles.checkbox, pressed ? { opacity: 0.7 } : null]}
          onPress={() => onToggleDone(item.id)}
          hitSlop={4}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: item.done }}
          accessibilityLabel={item.done ? tx('Tamamlanmadı olarak işaretle', 'Mark as not done') : tx('Tamamlandı olarak işaretle', 'Mark as done')}
        >
          <Ionicons
            name={item.done ? 'checkmark-circle' : 'ellipse-outline'}
            size={24}
            color={item.done ? homeColors.success : overdue ? homeColors.danger : homeColors.accentMuted}
          />
        </Pressable>
        {/* Same as the web: tapping the text ticks / unticks; editing is in the long-press menu. */}
        <Pressable
          style={styles.checkRowBody}
          onPress={() => onToggleDone(item.id)}
          onLongPress={() => { haptic('selection'); onLongPress(item); }}
          delayLongPress={350}
          accessibilityRole="button"
          accessibilityHint={tx('Dokun: tamamlandı/geri al. Uzun bas: düzenle ve diğer işlemler.', 'Tap to tick or untick. Long press to edit and more.')}
          accessibilityActions={[{ name: 'longpress', label: tx('İşlemler', 'Actions') }]}
          onAccessibilityAction={(event) => { if (event.nativeEvent.actionName === 'longpress') onLongPress(item); }}
        >
          <HText style={[styles.checkText, item.done ? styles.checkTextDone : null]} numberOfLines={2}>{item.text}</HText>
          {metaParts.length > 0 ? (
            <HText style={styles.checkMeta} numberOfLines={1}>
              {metaParts.map((part, index) => (
                <HText key={part.key} style={{ color: part.color }}>{`${index > 0 ? ' · ' : ''}${part.text}`}</HText>
              ))}
            </HText>
          ) : null}
          {item.note ? <HText style={styles.checkNote} numberOfLines={1}>{item.note}</HText> : null}
        </Pressable>
      </View>
    </ReanimatedSwipeable>
  );
});

function ChecklistSectionComponent({
  items,
  language,
  tx,
  scope,
  isExpanded,
  historyCollapsed,
  onScopeChange,
  onToggleExpanded,
  onToggleHistory,
  onToggleDone,
  onSwipeComplete,
  onToggleToday,
  onDefer,
  onDelete,
  onEdit,
  onMove,
  onDeleteCategory,
  onArchiveCompleted,
  lingeringDone,
}: Props) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | string>('all');
  const [sortMode, setSortMode] = useState(false);
  const [sheetItemId, setSheetItemId] = useState<string | null>(null);

  const categories = useMemo(
    () => Array.from(new Set(items.map((item) => normalizeChecklistCategory(item.category)).filter(Boolean))),
    [items],
  );

  // A removed category can no longer be the active filter.
  useEffect(() => {
    if (categoryFilter !== 'all' && !categories.includes(categoryFilter)) setCategoryFilter('all');
  }, [categories, categoryFilter]);

  const scopeCounts = useMemo(() => {
    const now = Date.now();
    const counts = {} as Record<ChecklistScope, number>;
    CHECKLIST_SCOPES.forEach((entry) => {
      counts[entry] = items.filter((item) => matchesChecklistScope(item, entry, now)).length;
    });
    return counts;
  }, [items]);

  // Items ticked on this visit stay in their list (struck through) until the user leaves the tab.
  const isLingering = useCallback((item: WeeklyChecklistItem) => {
    const entry = item.done ? lingeringDone?.[item.id] : undefined;
    if (!entry) return false;
    if (scope === 'open' || scope === 'all') return true;
    if (scope === 'today') return entry.focus;
    if (scope === 'overdue') return entry.overdue;
    return false;
  }, [lingeringDone, scope]);

  const filtered = useMemo(() => {
    const now = Date.now();
    return items
      .filter((item) => matchesChecklistScope(item, scope, now) || isLingering(item))
      .filter((item) => categoryFilter === 'all' || normalizeChecklistCategory(item.category) === categoryFilter);
  }, [categoryFilter, isLingering, items, scope]);

  const collapsedSource = useMemo(
    () => (scope === 'done' ? filtered : filtered.filter((item) => !item.done || isLingering(item))),
    [filtered, isLingering, scope],
  );
  const visible = isExpanded ? filtered : collapsedSource.slice(0, COLLAPSED_PREVIEW_COUNT);
  const hiddenCount = isExpanded ? 0 : Math.max(collapsedSource.length - visible.length, 0);

  // Reordering only makes sense when the visible list is a contiguous slice of the full list (same as the web).
  const canReorder = categoryFilter === 'all' && (scope === 'open' || scope === 'all');

  const completedHistory = useMemo(
    () => items
      .filter((item) => item.done && item.completedAt)
      .sort((left, right) => (right.completedAt || 0) - (left.completedAt || 0))
      .slice(0, 5),
    [items],
  );
  const showHistory = completedHistory.length > 0 && scope !== 'done' && scope !== 'all';

  const totals = useMemo(() => ({
    total: items.reduce((sum, item) => sum + (item.durationMinutes || 0), 0),
    pending: items.filter((item) => !item.done).reduce((sum, item) => sum + (item.durationMinutes || 0), 0),
  }), [items]);

  const sheetItem = sheetItemId ? items.find((item) => item.id === sheetItemId) || null : null;
  const openSheet = useCallback((item: WeeklyChecklistItem) => setSheetItemId(item.id), []);
  const closeSheet = useCallback(() => setSheetItemId(null), []);
  const runSheetAction = (action: () => void) => {
    setSheetItemId(null);
    action();
  };

  const startSortMode = () => {
    if (!canReorder) {
      setCategoryFilter('all');
      if (scope !== 'open' && scope !== 'all') onScopeChange('open');
    }
    setSortMode(true);
  };

  const emptyMessage = (() => {
    if (categoryFilter !== 'all') return tx('Bu kategoride checklist maddesi yok.', 'No checklist items in this category.');
    if (scope === 'today') return tx('Bugün odağına eklenmiş checklist maddesi yok.', 'No checklist items in today focus.');
    if (scope === 'overdue') return tx('Geciken checklist maddesi yok.', 'No overdue checklist items.');
    if (scope === 'deferred') return tx('Yarına taşınmış checklist maddesi yok.', 'No items moved to tomorrow.');
    if (scope === 'done') return tx('Tamamlanan checklist maddesi yok.', 'No completed checklist items.');
    if (scope === 'open') return items.length > 0 ? tx('Açık checklist maddesi yok.', 'No open checklist items.') : tx('Henüz checklist maddesi yok.', 'No checklist items yet.');
    return tx('Henüz checklist maddesi yok.', 'No checklist items yet.');
  })();

  return (
    <AppCard style={styles.card}>
      <View style={styles.sectionHeaderRow}>
        <View style={styles.titleWithBadge}>
          <HText style={styles.sectionTitle} accessibilityRole="header">{tx('Checklist', 'Checklist')}</HText>
          {scopeCounts.open > 0 ? <HText style={styles.countBadge}>{scopeCounts.open}</HText> : null}
        </View>
        <View style={styles.headerActions}>
          <Pressable
            style={({ pressed }) => [[styles.headerPill, sortMode ? styles.chipActive : null], pressed ? { opacity: 0.7 } : null]}
            onPress={() => (sortMode ? setSortMode(false) : startSortMode())}
            accessibilityRole="button"
            accessibilityState={{ selected: sortMode }}
            hitSlop={6}
          >
            <Ionicons name="swap-vertical" size={14} color={sortMode ? homeColors.chipActiveText : homeColors.chipText} />
            <HText style={[styles.headerPillText, sortMode ? styles.chipTextActive : null]}>{sortMode ? tx('Bitti', 'Done') : tx('Sırala', 'Sort')}</HText>
          </Pressable>
          <Pressable style={({ pressed }) => [styles.headerPill, pressed ? { opacity: 0.7 } : null]} onPress={onToggleExpanded} accessibilityRole="button" accessibilityState={{ expanded: isExpanded }} hitSlop={6}>
            <HText style={styles.headerPillText}>{isExpanded ? tx('Daralt', 'Collapse') : tx('Aç', 'Open')}</HText>
          </Pressable>
        </View>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chipScrollRow}>
        {CHECKLIST_SCOPES.map((entry) => {
          const isActive = scope === entry && (entry !== 'all' || categoryFilter === 'all');
          const label = getChecklistScopeLabel(entry, language);
          return (
            <Pressable
              key={entry}
              style={({ pressed }) => [[styles.chip, isActive ? styles.chipActive : null], pressed ? { opacity: 0.7 } : null]}
              onPress={() => {
                if (entry === 'all') setCategoryFilter('all');
                onScopeChange(entry);
              }}
              accessibilityRole="button"
              accessibilityLabel={`${label} ${scopeCounts[entry]}`}
              accessibilityState={{ selected: isActive }}
            >
              <HText style={[styles.chipText, isActive ? styles.chipTextActive : null]}>{label}</HText>
              <HText style={[styles.chipCount, isActive ? styles.chipTextActive : null]}>{scopeCounts[entry]}</HText>
            </Pressable>
          );
        })}
      </ScrollView>

      {categories.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chipScrollRow}>
          {categories.map((category) => {
            const isActive = categoryFilter === category;
            const tone = getChecklistCategoryTone(category);
            return (
              <View
                key={`filter-${category}`}
                style={[styles.categoryChip, {
                  backgroundColor: isActive ? tone.activeBackgroundColor : tone.backgroundColor,
                  borderColor: isActive ? tone.activeBorderColor : tone.borderColor,
                }]}
              >
                <Pressable
                  style={({ pressed }) => [styles.categoryChipLabel, pressed ? { opacity: 0.7 } : null]}
                  onPress={() => setCategoryFilter((current) => (current === category ? 'all' : category))}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isActive }}
                >
                  <HText style={[styles.chipText, { color: tone.textColor }]}>{category}</HText>
                </Pressable>
                <Pressable
                  style={({ pressed }) => [styles.categoryChipDelete, pressed ? { opacity: 0.7 } : null]}
                  onPress={() => onDeleteCategory(category)}
                  hitSlop={{ top: 10, bottom: 10, left: 6, right: 10 }}
                  accessibilityRole="button"
                  accessibilityLabel={tx(`"${category}" kategorisini kaldır`, `Remove category "${category}"`)}
                >
                  <Ionicons name="close" size={14} color={tone.textColor} />
                </Pressable>
              </View>
            );
          })}
        </ScrollView>
      ) : null}

      {sortMode && !canReorder ? (
        <HText style={styles.hintText}>
          {tx('Sıralamak için "Açık" veya "Tümü" kapsamını seç ve kategori filtresini kaldır.', 'To reorder, choose "Open" or "All" and clear the category filter.')}
        </HText>
      ) : null}

      {visible.length > 0 ? (
        <View style={styles.listGap}>
          {visible.map((item, index) => {
            const previous = visible[index - 1];
            const next = visible[index + 1];
            const upNeighborId = canReorder && !item.done && previous && !previous.done ? previous.id : null;
            const downNeighborId = canReorder && !item.done && next && !next.done ? next.id : null;
            return (
              <ChecklistRow
                key={item.id}
                item={item}
                language={language}
                tx={tx}
                sortMode={sortMode}
                upNeighborId={upNeighborId}
                downNeighborId={downNeighborId}
                onToggleDone={onToggleDone}
                onSwipeComplete={onSwipeComplete}
                onToggleToday={onToggleToday}
                onDefer={onDefer}
                onDelete={onDelete}
                onEdit={onEdit}
                onLongPress={openSheet}
                onMove={onMove}
              />
            );
          })}
        </View>
      ) : (
        <HText style={styles.emptyText}>
          {isExpanded ? emptyMessage : tx('Tamamlanmamış checklist maddesi yok.', 'No incomplete checklist items.')}
        </HText>
      )}
      {hiddenCount > 0 ? (
        <Pressable onPress={onToggleExpanded} accessibilityRole="button" hitSlop={6}>
          <HText style={styles.linkText}>{tx(`+${hiddenCount} madde daha göster`, `Show ${hiddenCount} more`)}</HText>
        </Pressable>
      ) : null}

      {showHistory ? (
        <View style={styles.subsection}>
          <Pressable
            style={({ pressed }) => [styles.disclosureRow, pressed ? { opacity: 0.7 } : null]}
            onPress={onToggleHistory}
            accessibilityRole="button"
            accessibilityState={{ expanded: !historyCollapsed }}
          >
            <Ionicons name={historyCollapsed ? 'chevron-forward' : 'chevron-down'} size={16} color={homeColors.textMuted} />
            <HText style={styles.disclosureText}>
              {historyCollapsed
                ? tx(`Geçmişi göster (${completedHistory.length})`, `Show history (${completedHistory.length})`)
                : tx('Geçmişi gizle', 'Hide history')}
            </HText>
          </Pressable>
          {historyCollapsed ? null : completedHistory.map((item) => (
            <View key={`history-${item.id}`} style={styles.historyRow}>
              <Ionicons name="checkmark-circle" size={18} color={homeColors.success} />
              <View style={styles.flex1}>
                <HText style={styles.historyTitle} numberOfLines={1}>{item.text}</HText>
                <HText style={styles.mutedText}>{formatChecklistHistoryTime(item.completedAt || item.createdAt || Date.now(), language)}</HText>
              </View>
              <Pressable
                style={({ pressed }) => [styles.smallButton, pressed ? { opacity: 0.7 } : null]}
                onPress={() => onToggleDone(item.id)}
                accessibilityRole="button"
                accessibilityLabel={tx(`"${item.text}" maddesini geri al`, `Restore "${item.text}"`)}
              >
                <HText style={styles.smallButtonText}>{tx('Geri al', 'Undo')}</HText>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}

      {isExpanded ? (
        <View style={styles.checklistFooter}>
          <HText style={styles.mutedText}>
            {`${tx('Kategori', 'Categories')}: ${categories.length} · ${tx('Toplam', 'Total')}: ${totals.total > 0 ? formatChecklistDuration(totals.total, language) : '--'} · ${tx('Kalan', 'Remaining')}: ${totals.pending > 0 ? formatChecklistDuration(totals.pending, language) : '--'}`}
          </HText>
          {scopeCounts.done > 0 ? (
            <Pressable style={({ pressed }) => [styles.smallButton, pressed ? { opacity: 0.7 } : null]} onPress={onArchiveCompleted} accessibilityRole="button" hitSlop={4}>
              <Ionicons name="archive-outline" size={14} color={homeColors.accent} />
              <HText style={styles.smallButtonText}>{tx(`Tamamlananları arşivle (${scopeCounts.done})`, `Archive completed (${scopeCounts.done})`)}</HText>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <Modal animationType="fade" transparent visible={sheetItem !== null} onRequestClose={closeSheet}>
        <View style={styles.sheetOverlay}>
          <Pressable style={styles.modalBackdrop} onPress={closeSheet} accessibilityRole="button" accessibilityLabel={tx('Kapat', 'Close')} />
          {sheetItem ? (
            <View style={styles.sheetCard}>
              <HText style={styles.sheetTitle} numberOfLines={2}>{sheetItem.text}</HText>
              <SheetButton icon="create-outline" label={tx('Düzenle', 'Edit')} onPress={() => runSheetAction(() => onEdit(sheetItem))} />
              {!sheetItem.done ? (
                <>
                  <SheetButton icon="swap-vertical" label={tx('Taşı', 'Move')} onPress={() => runSheetAction(startSortMode)} />
                  <SheetButton
                    icon="sunny-outline"
                    label={isChecklistItemTodayActive(sheetItem) ? tx('Bugünden çıkar', 'Remove from today') : tx('Bugün', 'Today')}
                    onPress={() => runSheetAction(() => onToggleToday(sheetItem.id))}
                  />
                  <SheetButton
                    icon="arrow-redo-outline"
                    label={isChecklistItemDeferred(sheetItem) ? tx('Ertelemeyi geri al', 'Undo defer') : tx('Ertele (yarına)', 'Defer (tomorrow)')}
                    onPress={() => runSheetAction(() => onDefer(sheetItem.id))}
                  />
                </>
              ) : (
                <SheetButton icon="arrow-undo-outline" label={tx('Tamamlanmadı yap', 'Mark as not done')} onPress={() => runSheetAction(() => onToggleDone(sheetItem.id))} />
              )}
              <SheetButton icon="trash-outline" label={tx('Sil', 'Delete')} danger onPress={() => runSheetAction(() => onDelete(sheetItem.id))} />
            </View>
          ) : null}
        </View>
      </Modal>
    </AppCard>
  );
}

const SheetButton = ({ icon, label, danger, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; danger?: boolean; onPress: () => void }) => (
  <Pressable style={({ pressed }) => [styles.sheetButton, pressed ? styles.pressed : null]} onPress={onPress} accessibilityRole="button">
    <Ionicons name={icon} size={20} color={danger ? homeColors.danger : homeColors.accent} />
    <HText style={[styles.sheetButtonText, danger ? styles.errorText : null]}>{label}</HText>
  </Pressable>
);

export const ChecklistSection = React.memo(ChecklistSectionComponent);
