import { Ionicons } from '@expo/vector-icons';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextLayoutEventData,
  View,
} from 'react-native';

import { homeColors } from '@/components/screens/home/homeTheme';
import { uiColors, uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';

import { findBlockIndex, type TextBlock } from './ttsCore';

/** Above this size words are not individually pressable (keeps rendering fast); a line tap starts at the line. */
const INTERACTIVE_WORD_LIMIT = 60000;
const PADDING = 16;

type LineMetric = { length: number; y: number; height: number };
type BlockLayout = { y: number; lines: LineMetric[] };

type BlockProps = {
  index: number;
  block: TextBlock;
  highlightStart: number;
  phase: 'read' | 'current' | 'unread';
  marks: string;
  live: boolean;
  interactive: boolean;
  onWordPress: (position: number) => void;
  onBlockLayout: (index: number, y: number) => void;
  onBlockLines: (index: number, lines: LineMetric[]) => void;
};

const ReaderBlock = memo(function ReaderBlock(props: BlockProps) {
  const { index, block, highlightStart, phase, marks, live, interactive, onWordPress, onBlockLayout, onBlockLines } = props;
  const handleLayout = (event: LayoutChangeEvent) => onBlockLayout(index, event.nativeEvent.layout.y);
  const handleTextLayout = (event: NativeSyntheticEvent<TextLayoutEventData>) => {
    onBlockLines(index, event.nativeEvent.lines.map((line) => ({ length: line.text.length, y: line.y, height: line.height })));
  };
  if (!block.segments.length) {
    return <Text style={styles.line} onLayout={handleLayout} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{' '}</Text>;
  }
  const markSet = marks ? new Set(marks.split(',').map(Number)) : null;
  const currentStyle = live ? styles.wordCurrent : styles.wordCursor;

  if (!interactive) {
    // Large texts: one pressable line; only the highlighted word is split out.
    const segment = highlightStart >= 0 ? block.segments.find((item) => item.isWord && highlightStart >= item.start && highlightStart < item.end) : undefined;
    return (
      <Text
        style={[styles.line, phase === 'read' ? styles.read : null]}
        onLayout={handleLayout}
        onTextLayout={handleTextLayout}
        onPress={() => onWordPress(block.segments.find((item) => item.isWord)?.start ?? block.start)}
        maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
      >
        {segment ? (
          <>
            {blockText(block, block.start, segment.start)}
            <Text style={currentStyle}>{segment.text}</Text>
            {blockText(block, segment.end, block.end)}
          </>
        ) : blockText(block, block.start, block.end)}
      </Text>
    );
  }

  return (
    <Text
      style={[styles.line, phase === 'read' ? styles.read : null]}
      onLayout={handleLayout}
      onTextLayout={handleTextLayout}
      maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
    >
      {block.segments.map((segment) => {
        if (!segment.isWord) return segment.text;
        const isCurrent = highlightStart >= segment.start && highlightStart < segment.end;
        const isRead = phase === 'current' && highlightStart >= 0 && segment.end <= highlightStart;
        return (
          <Text
            key={segment.start}
            onPress={() => onWordPress(segment.start)}
            style={[isRead ? styles.read : null, markSet?.has(segment.start) ? styles.wordMark : null, isCurrent ? currentStyle : null]}
          >
            {segment.text}
          </Text>
        );
      })}
    </Text>
  );
});

const blockText = (block: TextBlock, from: number, to: number) =>
  block.segments
    .filter((segment) => segment.end > from && segment.start < to)
    .map((segment) => segment.text.slice(Math.max(0, from - segment.start), Math.min(segment.text.length, to - segment.start)))
    .join('');

type TtsReaderProps = {
  text: string;
  blocks: TextBlock[];
  highlightStart: number;
  live: boolean;
  bookmarkPositions: number[];
  onWordPress: (position: number) => void;
  emptyLabel: string;
  followLabel: string;
};

export function TtsReader({ text, blocks, highlightStart, live, bookmarkPositions, onWordPress, emptyLabel, followLabel }: TtsReaderProps) {
  const scrollRef = useRef<ScrollView>(null);
  const layoutsRef = useRef<Map<number, BlockLayout>>(new Map());
  const scrollYRef = useRef(0);
  const viewportRef = useRef(0);
  const [following, setFollowing] = useState(true);
  const [layoutTick, setLayoutTick] = useState(0);
  const layoutTickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const interactive = text.length <= INTERACTIVE_WORD_LIMIT;
  const currentBlockIndex = highlightStart >= 0 ? findBlockIndex(blocks, highlightStart) : -1;

  // Reset measured layouts synchronously when the text changes (an effect could run after the new onLayout events).
  // Blocks are re-keyed per text version so every block reports a fresh onLayout.
  const measuredBlocksRef = useRef(blocks);
  const blocksVersionRef = useRef(0);
  if (measuredBlocksRef.current !== blocks) {
    measuredBlocksRef.current = blocks;
    blocksVersionRef.current += 1;
    layoutsRef.current = new Map();
  }
  const blocksVersion = blocksVersionRef.current;

  useEffect(() => {
    if (live) setFollowing(true);
  }, [live]);

  useEffect(() => () => {
    if (layoutTickTimerRef.current) clearTimeout(layoutTickTimerRef.current);
  }, []);

  const marksByBlock = useMemo(() => {
    const map = new Map<number, number[]>();
    bookmarkPositions.forEach((position) => {
      const index = findBlockIndex(blocks, position);
      const segment = blocks[index]?.segments.find((item) => item.isWord && item.end > position);
      if (!segment) return;
      const list = map.get(index) || [];
      list.push(segment.start);
      map.set(index, list);
    });
    return map;
  }, [blocks, bookmarkPositions]);

  // Layout of the first blocks arrives after the first highlight; re-run the scroll once layouts settle.
  const bumpLayoutTick = useCallback(() => {
    if (layoutTickTimerRef.current) return;
    layoutTickTimerRef.current = setTimeout(() => {
      layoutTickTimerRef.current = null;
      setLayoutTick((value) => value + 1);
    }, 120);
  }, []);

  const handleBlockLayout = useCallback((index: number, y: number) => {
    const current = layoutsRef.current.get(index);
    layoutsRef.current.set(index, { y, lines: current?.lines || [] });
    bumpLayoutTick();
  }, [bumpLayoutTick]);

  const handleBlockLines = useCallback((index: number, lines: LineMetric[]) => {
    const current = layoutsRef.current.get(index);
    layoutsRef.current.set(index, { y: current?.y ?? 0, lines });
  }, []);

  // Real line metrics (onTextLayout) instead of a chars-per-line guess.
  const getWordY = useCallback((position: number) => {
    const index = findBlockIndex(blocks, position);
    const layout = layoutsRef.current.get(index);
    const block = blocks[index];
    if (!layout || !block) return null;
    let offset = position - block.start;
    for (const line of layout.lines) {
      if (offset < line.length) return { y: layout.y + line.y, height: line.height };
      offset -= line.length;
    }
    const last = layout.lines[layout.lines.length - 1];
    return { y: layout.y + (last ? last.y : 0), height: last ? last.height : 26 };
  }, [blocks]);

  const scrollToHighlight = useCallback((animated: boolean) => {
    if (highlightStart < 0 || !scrollRef.current) return;
    const word = getWordY(highlightStart);
    if (!word) return;
    const viewport = viewportRef.current;
    if (!viewport) return;
    const top = word.y + PADDING;
    const visibleTop = scrollYRef.current + viewport * 0.15;
    const visibleBottom = scrollYRef.current + viewport * 0.7;
    if (top >= visibleTop && top + word.height <= visibleBottom) return;
    scrollRef.current.scrollTo({ y: Math.max(0, top - viewport * 0.35), animated });
  }, [getWordY, highlightStart]);

  useEffect(() => {
    if (!following) return;
    scrollToHighlight(live);
  }, [following, live, scrollToHighlight, layoutTick]);

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    scrollYRef.current = event.nativeEvent.contentOffset.y;
  };

  return (
    <View style={styles.wrap}>
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        onScroll={handleScroll}
        scrollEventThrottle={32}
        onScrollBeginDrag={() => {
          if (live) setFollowing(false);
        }}
        onLayout={(event) => {
          viewportRef.current = event.nativeEvent.layout.height;
        }}
        keyboardShouldPersistTaps="handled"
      >
        {text ? (
          blocks.map((block, index) => (
            <ReaderBlock
              key={`${blocksVersion}:${block.start}`}
              index={index}
              block={block}
              highlightStart={index === currentBlockIndex ? highlightStart : -1}
              phase={currentBlockIndex < 0 ? 'unread' : index < currentBlockIndex ? 'read' : index === currentBlockIndex ? 'current' : 'unread'}
              marks={(marksByBlock.get(index) || []).join(',')}
              live={live}
              interactive={interactive}
              onWordPress={onWordPress}
              onBlockLayout={handleBlockLayout}
              onBlockLines={handleBlockLines}
            />
          ))
        ) : (
          <Text style={styles.placeholder}>{emptyLabel}</Text>
        )}
      </ScrollView>
      {!following && live ? (
        <Pressable
          style={({ pressed }) => [styles.followButton, pressed ? styles.pressed : null]}
          onPress={() => setFollowing(true)}
          accessibilityRole="button"
          accessibilityLabel={followLabel}
          hitSlop={6}
        >
          <Ionicons name="locate-outline" size={16} color={homeColors.chipActiveText} />
          <Text style={styles.followText}>{followLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, position: 'relative' },
  scroll: {
    flex: 1,
    borderRadius: 16,
    backgroundColor: homeColors.surface,
    borderWidth: 1,
    borderColor: homeColors.border,
  },
  content: { padding: PADDING, paddingBottom: PADDING * 2 },
  line: { color: homeColors.textPrimary, fontSize: 18, lineHeight: 29 },
  read: { color: uiColors.textSecondary },
  wordCurrent: { color: '#0F172A', backgroundColor: '#F5B342' },
  wordCursor: { backgroundColor: 'rgba(242, 169, 59, 0.28)' },
  wordMark: { backgroundColor: 'rgba(250, 204, 21, 0.18)' },
  placeholder: { color: homeColors.textMuted, fontSize: 16 },
  followButton: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: homeColors.chipActiveBorder,
    backgroundColor: homeColors.chipActive,
  },
  followText: { color: homeColors.chipActiveText, fontSize: 13, fontFamily: uiFonts.bold },
  pressed: { opacity: 0.7 },
});
