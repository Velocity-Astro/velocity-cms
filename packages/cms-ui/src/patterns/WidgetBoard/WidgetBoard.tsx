import { ArrowDown, ArrowUp, EyeOff, GripVertical } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { isTextDropItem, useDrag, useDrop } from 'react-aria-components';
import { IconButton } from '../../components/IconButton/index.js';
import { Segmented } from '../../components/Segmented/index.js';
import {
  widgetBodyVariants,
  widgetBoardClass,
  widgetBoardGridClass,
  widgetBoardPanelClass,
  widgetEmptyClass,
  widgetGripClass,
  widgetIconSize,
  widgetNameClass,
  widgetTitleClass,
  widgetToolsClass,
  widgetSizesClass,
  widgetToolbarClass,
  widgetVariants,
} from './WidgetBoard.variants.js';

/** How wide a widget is: a third, half or two thirds of a row, or all of it. On a phone every widget takes the row. */
export type WidgetSize = 'third' | 'half' | 'twoThirds' | 'full';

export interface WidgetBoardItem {
  /** What `onMove`, `onResize` and `onHide` are called with. */
  readonly id: string;
  /** What the widget is called, on its tools while it is arranged: "Recent changes". */
  readonly label: string;
  readonly size: WidgetSize;
  /** The widths it may be given, narrowest first. With one, it shows no choice. */
  readonly sizes: readonly WidgetSize[];
  /** What it shows: a card. Nothing (`null`) takes no place, and while arranging says `labels.empty`. */
  readonly content: ReactNode;
}

/** The board's words, which it has none of its own. */
export interface WidgetBoardLabels {
  /** Names the choice of widths: "Width". */
  readonly width: string;
  /** Each width as its choice says it: "⅓", "½", "⅔", "Full". */
  readonly sizes: Readonly<Record<WidgetSize, string>>;
  /** The buttons that move a widget one place, given its label: "Move Recent changes earlier". */
  readonly earlier: (label: string) => string;
  readonly later: (label: string) => string;
  /** The button that hides a widget, given its label: "Hide Recent changes". */
  readonly hide: (label: string) => string;
  /** Said in a widget that has nothing to show right now. */
  readonly empty: string;
}

export interface WidgetBoardProps {
  /** Names the board for screen readers, such as "Home". */
  readonly label: string;
  readonly items: readonly WidgetBoardItem[];
  readonly labels: WidgetBoardLabels;
  /** Arranging: each widget gets its tools and can be dragged, and `panel` is shown. */
  readonly isEditing?: boolean;
  /** What goes with arranging: which widgets are shown, and the way to finish. Shown only while arranging. */
  readonly panel?: ReactNode;
  /** Names the panel for screen readers, such as "Widgets". */
  readonly panelLabel?: string;
  /** Called with a widget's id and the place, among `items`, it is to have. Never called for the place it has. */
  readonly onMove?: (id: string, index: number) => void;
  readonly onResize?: (id: string, size: WidgetSize) => void;
  readonly onHide?: (id: string) => void;
}

/** What a dragged widget is carried as. Only a widget of a board like this one is taken. */
const WIDGET = 'application/x-velocity-cms-widget';

/**
 * Widgets in rows of twelve columns, each as wide as its size: a dashboard. While it is arranged,
 * each widget can be dragged to another place, moved a place with its buttons, given another
 * width and hidden, and the panel the screen gives is shown beside it.
 */
export function WidgetBoard({ label, items, labels, isEditing = false, panel, panelLabel, onMove, onResize, onHide }: WidgetBoardProps) {
  const move = (id: string, index: number) => {
    const from = items.findIndex((item) => item.id === id);
    if (from !== -1 && index >= 0 && index < items.length && index !== from) onMove?.(id, index);
  };
  const grid = (
    <div role="group" aria-label={label} className={widgetBoardGridClass}>
      {items.map((item, index) => (
        <Widget key={item.id} item={item} index={index} count={items.length} isEditing={isEditing} labels={labels} onMove={move} onResize={onResize} onHide={onHide} />
      ))}
    </div>
  );
  if (!isEditing || panel === undefined) return grid;
  return (
    <div className={widgetBoardClass}>
      <aside aria-label={panelLabel} className={widgetBoardPanelClass}>
        {panel}
      </aside>
      {grid}
    </div>
  );
}

interface WidgetProps extends Pick<WidgetBoardProps, 'labels'> {
  readonly onResize: ((id: string, size: WidgetSize) => void) | undefined;
  readonly onHide: ((id: string) => void) | undefined;
  readonly item: WidgetBoardItem;
  readonly index: number;
  readonly count: number;
  readonly isEditing: boolean;
  readonly onMove: (id: string, index: number) => void;
}

/** One widget: as it is, or, while arranged, a frame with its tools that is dragged and takes what is dropped on it. */
function Widget({ item, index, count, isEditing, labels, onMove, onResize, onHide }: WidgetProps) {
  const place = useRef<HTMLDivElement>(null);
  const [isTarget, setTarget] = useState(false);
  const { dragProps, isDragging } = useDrag({ isDisabled: !isEditing, getItems: () => [{ [WIDGET]: item.id }], getAllowedDropOperations: () => ['move'] });
  const { dropProps } = useDrop({
    ref: place,
    isDisabled: !isEditing,
    getDropOperation: (types) => (types.has(WIDGET) ? 'move' : 'cancel'),
    onDropEnter: () => setTarget(true),
    onDropExit: () => setTarget(false),
    onDrop: (event) => {
      setTarget(false);
      const [dropped] = event.items.filter(isTextDropItem);
      void dropped?.getText(WIDGET).then((id) => onMove(id, index));
    },
  });
  if (!isEditing) {
    return <div className={widgetVariants({ size: item.size, state: 'shown' })}>{item.content}</div>;
  }
  const state = isDragging ? 'dragging' : isTarget ? 'target' : 'editing';
  return (
    <div ref={place} className={widgetVariants({ size: item.size, state })} {...dragProps} {...dropProps}>
      <div className={widgetToolbarClass}>
        <span className={widgetTitleClass}>
          <span className={widgetGripClass} aria-hidden="true">
            <GripVertical size={widgetIconSize} />
          </span>
          <span className={widgetNameClass}>{item.label}</span>
        </span>
        <span className={widgetToolsClass}>
          {item.sizes.length > 1 && (
            <span className={widgetSizesClass}>
              <Segmented label={`${labels.width}: ${item.label}`} options={item.sizes.map((size) => ({ id: size, label: labels.sizes[size] }))} selected={item.size} onChange={(size) => onResize?.(item.id, size as WidgetSize)} />
            </span>
          )}
          <IconButton size="sm" icon={ArrowUp} label={labels.earlier(item.label)} isDisabled={index === 0} onPress={() => onMove(item.id, index - 1)} />
          <IconButton size="sm" icon={ArrowDown} label={labels.later(item.label)} isDisabled={index === count - 1} onPress={() => onMove(item.id, index + 1)} />
          <IconButton size="sm" icon={EyeOff} label={labels.hide(item.label)} onPress={() => onHide?.(item.id)} />
        </span>
      </div>
      <div className={widgetBodyVariants({ isEditing: true })} inert>
        {item.content}
      </div>
      <p className={widgetEmptyClass}>{labels.empty}</p>
    </div>
  );
}
