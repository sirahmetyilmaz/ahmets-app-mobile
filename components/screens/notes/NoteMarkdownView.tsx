import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import { uiColors, uiMaxFontSizeMultiplier, uiFonts } from '@/constants/uiTheme';

import { parseNoteBlocks, type InlineSegment, type NoteBlock } from './noteMarkdown';

const ACCENT = '#F7C77A';

const renderInline = (segments: InlineSegment[], baseKey: string) =>
  segments.map((segment, index) => (
    <Text
      key={`${baseKey}-${index}`}
      style={[
        segment.bold ? styles.bold : null,
        segment.italic ? styles.italic : null,
        segment.strike ? styles.strike : null,
        segment.code ? styles.code : null,
      ]}
    >
      {segment.text}
    </Text>
  ));

interface NoteMarkdownViewProps {
  content: string;
  /** When given, checklist items are tappable and report their (0-based) source line. */
  onToggleTask?: (line: number) => void;
  emptyText?: string;
  checkboxLabel?: (checked: boolean) => string;
}

/** Renders the markdown subset used by notes (same rules as the web app). */
export function NoteMarkdownView({ content, onToggleTask, emptyText, checkboxLabel }: NoteMarkdownViewProps) {
  // Runs of empty lines collapse into one gap; leading/trailing empty lines are dropped.
  const blocks = useMemo(() => {
    const parsed = parseNoteBlocks(content);
    const first = parsed.findIndex((block) => block.kind !== 'blank');
    if (first === -1) return [] as NoteBlock[];
    let last = parsed.length - 1;
    while (last > first && parsed[last].kind === 'blank') last -= 1;
    return parsed
      .slice(first, last + 1)
      .filter((block, index, list) => !(block.kind === 'blank' && list[index - 1]?.kind === 'blank'));
  }, [content]);

  if (!blocks.length) {
    return <Text style={[styles.text, styles.empty]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{emptyText || ''}</Text>;
  }

  const renderBlock = (block: NoteBlock) => {
    const key = `b-${block.line}`;
    switch (block.kind) {
      case 'blank':
        return <View key={key} style={styles.gap} />;
      case 'rule':
        return <View key={key} style={styles.rule} />;
      case 'heading':
        return (
          <Text
            key={key}
            accessibilityRole="header"
            style={[styles.text, block.level === 1 ? styles.h1 : block.level === 2 ? styles.h2 : styles.h3]}
            maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
          >
            {renderInline(block.segments, key)}
          </Text>
        );
      case 'task': {
        const row = (
          <>
            <Ionicons
              name={block.checked ? 'checkbox' : 'square-outline'}
              size={22}
              color={block.checked ? uiColors.success : uiColors.textSecondary}
              style={styles.checkbox}
            />
            <Text style={[styles.text, styles.rowText, block.checked ? styles.taskDone : null]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              {block.segments.length ? renderInline(block.segments, key) : ' '}
            </Text>
          </>
        );
        return onToggleTask ? (
          <TouchableOpacity
            key={key}
            style={[styles.row, styles.taskRow, { paddingLeft: block.indent * 18 }]}
            onPress={() => onToggleTask(block.line)}
            hitSlop={{ top: 4, bottom: 4 }}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: block.checked }}
            accessibilityLabel={checkboxLabel ? checkboxLabel(block.checked) : undefined}
            activeOpacity={0.6}
          >
            {row}
          </TouchableOpacity>
        ) : (
          <View key={key} style={[styles.row, styles.taskRow, { paddingLeft: block.indent * 18 }]}>{row}</View>
        );
      }
      case 'bullet':
      case 'ordered':
        return (
          <View key={key} style={[styles.row, { paddingLeft: block.indent * 18 }]}>
            <Text style={[styles.text, styles.marker]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              {block.kind === 'bullet' ? '•' : `${block.marker}.`}
            </Text>
            <Text style={[styles.text, styles.rowText]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{renderInline(block.segments, key)}</Text>
          </View>
        );
      case 'quote':
        return (
          <View key={key} style={styles.quote}>
            <Text style={[styles.text, styles.quoteText]} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>{renderInline(block.segments, key)}</Text>
          </View>
        );
      default:
        return (
          <Text key={key} style={styles.text} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
            {renderInline(block.segments, key)}
          </Text>
        );
    }
  };

  return <View style={styles.container}>{blocks.map(renderBlock)}</View>;
}

const styles = StyleSheet.create({
  container: {
    gap: 2,
  },
  text: {
    color: uiColors.textPrimary,
    fontSize: 17,
    lineHeight: 25,
  },
  empty: {
    color: uiColors.textMuted,
  },
  bold: {
    fontFamily: uiFonts.extrabold,
  },
  italic: {
    fontStyle: 'italic',
  },
  strike: {
    textDecorationLine: 'line-through',
  },
  code: {
    fontFamily: 'monospace',
    backgroundColor: 'rgba(255,255,255,0.08)',
    fontSize: 15,
  },
  gap: {
    height: 10,
  },
  rule: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: uiColors.border,
    marginVertical: 8,
  },
  h1: {
    fontSize: 22,
    lineHeight: 29,
    fontFamily: uiFonts.extrabold,
    marginTop: 6,
  },
  h2: {
    fontSize: 19,
    lineHeight: 26,
    fontFamily: uiFonts.extrabold,
    marginTop: 4,
  },
  h3: {
    fontSize: 17,
    lineHeight: 24,
    fontFamily: uiFonts.extrabold,
    color: uiColors.textSecondary,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  taskRow: {
    minHeight: 34,
    alignItems: 'center',
  },
  checkbox: {
    marginRight: 10,
  },
  rowText: {
    flex: 1,
  },
  taskDone: {
    color: uiColors.textMuted,
    textDecorationLine: 'line-through',
  },
  marker: {
    minWidth: 20,
    color: ACCENT,
    fontFamily: uiFonts.bold,
  },
  quote: {
    borderLeftWidth: 3,
    borderLeftColor: 'rgba(247, 199, 122, 0.5)',
    paddingLeft: 10,
    marginVertical: 2,
  },
  quoteText: {
    color: uiColors.textSecondary,
  },
});
