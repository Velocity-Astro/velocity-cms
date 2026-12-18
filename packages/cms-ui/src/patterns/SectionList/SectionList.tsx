import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, GripVertical, Plus, type LucideIcon } from 'lucide-react';
import { memo, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button as AriaButton, Disclosure, DisclosurePanel, Heading, isTextDropItem, useDrag, useDrop } from 'react-aria-components';
import { Button } from '../../components/Button/index.js';
import { IconButton } from '../../components/IconButton/index.js';
import { Menu, type MenuAction } from '../../components/Menu/index.js';
import { Tag } from '../../components/Tag/index.js';
import {
  sectionActionsVariants,
  sectionChevronClass,
  sectionDropLineClass,
  sectionGripClass,
  sectionHeaderVariants,
  sectionHeadingClass,
  sectionIconSize,
  sectionIconVariants,
  sectionListAddClass,
  sectionListClass,
  sectionListDescriptionClass,
  sectionListEmptyClass,
  sectionListErrorClass,
  sectionListItemsClass,
  sectionListLabelClass,
  sectionPanelClass,
  sectionPositionClass,
  sectionProblemClass,
  sectionDetailClass,
  sectionStepsClass,
  sectionStepButtonsClass,
  sectionSummaryClass,
  sectionTextClass,
  sectionTitleVariants,
  sectionTriggerClass,
  sectionVariants,
} from './SectionList.variants.js';
import { LabelWithTip, useFieldHelp } from '../../components/InfoTip/index.js';

export interface SectionListItem {
  /** Stays with the section for as long as it exists. */
  readonly id: string;
  /** What kind of section it is: "Call to action". */
  readonly title: string;
  /** A few of its own words, so two of a kind can be told apart while closed. */
  readonly summary?: string;
  readonly icon?: LucideIcon;
  /** A word beside the title for a section in an unusual state: "Hidden". It is also shown quieter. */
  readonly tag?: string;
  /** Who else is working in the section now, as words: "Ana Ruiz". Shown beside the title. */
  readonly presence?: string;
  /** What is wrong inside the section, shown while it is closed too. */
  readonly problem?: string;
  /** The section's own fields, shown when it is open. */
  readonly content: ReactNode;
  /** What else can be done with it, in a menu: duplicate, hide, remove. */
  readonly actions: readonly MenuAction[];
}

export interface SectionListProps {
  /** What the list holds, such as "Sections". */
  readonly label: string;
  readonly description?: string;
  /** What is wrong with the list as a whole. */
  readonly errorMessage?: string;
  readonly items: readonly SectionListItem[];
  /** The ids of the sections that are open. */
  readonly openIds: readonly string[];
  readonly onOpenChange: (id: string, isOpen: boolean) => void;
  /** Shown in place of the sections when there are none. */
  readonly emptyText: string;
  /** The words on the button that adds a section. */
  readonly addLabel: string;
  readonly onAdd: () => void;
  /** Set to stop more sections being added, when the list is full. */
  readonly isFull?: boolean;
  /** Called with where a section is and where it should go, counted from 0. */
  readonly onMove: (from: number, to: number) => void;
  /** Called with a section's id and the id of the action chosen from its menu. */
  readonly onAction: (id: string, action: string) => void;
  /** The names of a section's buttons, given its place counted from 1: "Move section 2 up". */
  readonly moveUpLabel: (position: number) => string;
  readonly moveDownLabel: (position: number) => string;
  readonly moreLabel: (position: number) => string;
  /** The name of the handle a section is dragged by: "Drag section 2". */
  readonly dragLabel: (position: number) => string;
  /** A section to bring into view, when it was chosen somewhere else on the screen. */
  readonly revealId?: string | undefined;
  /**
   * The words for going from an open section to the one before or after it, and for where it is
   * among them: "3 of 9". Given, an open section ends with them, so a person can work down the page
   * one section at a time without going back to the list.
   */
  readonly stepLabels?: StepLabels | undefined;
}

export interface StepLabels {
  readonly previous: string;
  readonly next: string;
  /** Where a section is, counted from 1, among all of them: "3 of 9". */
  readonly position: (position: number, total: number) => string;
}

/** Sections of different kinds in an order a person chooses. Each opens to show its own fields. */
export function SectionList({
  label,
  description,
  errorMessage,
  items,
  openIds,
  onOpenChange,
  emptyText,
  addLabel,
  onAdd,
  isFull = false,
  onMove,
  onAction,
  moveUpLabel,
  moveDownLabel,
  moreLabel,
  dragLabel,
  revealId,
  stepLabels,
}: SectionListProps) {
  const help = useFieldHelp(label, description);
  const labelId = useId();
  const ids = items.map((item) => item.id);
  const list = useRef<HTMLOListElement>(null);
  // What a row calls, as the list is given it now. The same for a row from one drawing to the next,
  // so a closed row nothing changed in is not drawn again with every key typed in an open one.
  const latest = useRef({ ids, onOpenChange, onMove, onAction });
  latest.current = { ids, onOpenChange, onMove, onAction };
  // The section stepped to from the one before or after it, and when, so the same one counts again.
  const [stepped, setStepped] = useState<{ readonly id: string; readonly at: number } | null>(null);
  const [said] = useState<RowCalls>(() => ({
    ids: () => latest.current.ids,
    openChange: (id, isOpen) => latest.current.onOpenChange(id, isOpen),
    move: (from, to) => latest.current.onMove(from, to),
    act: (id, action) => latest.current.onAction(id, action),
    step: (to) => {
      const id = latest.current.ids[to];
      if (id === undefined) return;
      latest.current.onOpenChange(id, true);
      setStepped({ id, at: Date.now() });
    },
  }));
  useEffect(() => {
    if (revealId === undefined) return;
    const section = [...(list.current?.children ?? [])].find((item) => item instanceof HTMLElement && item.dataset['section'] === revealId);
    // Not every browser-like place tests run in can scroll.
    if (section && typeof section.scrollIntoView === 'function') section.scrollIntoView({ block: 'nearest' });
  }, [revealId]);
  // A section stepped to comes to the top, and its heading takes the place in the keyboard's order
  // of the button that was pressed, which is gone with the section it was in.
  useEffect(() => {
    if (stepped === null) return;
    const section = [...(list.current?.children ?? [])].find((item) => item instanceof HTMLElement && item.dataset['section'] === stepped.id);
    if (!(section instanceof HTMLElement)) return;
    section.querySelector<HTMLElement>('button[aria-expanded]')?.focus({ preventScroll: true });
    if (typeof section.scrollIntoView === 'function') section.scrollIntoView({ block: 'start' });
  }, [stepped]);
  return (
    <div role="group" aria-labelledby={labelId} className={sectionListClass}>
      <LabelWithTip tip={help.tip}>
        <span id={labelId} className={sectionListLabelClass}>
          {label}
        </span>
      </LabelWithTip>
      {help.below !== undefined && <p className={sectionListDescriptionClass}>{help.below}</p>}
      {items.length === 0 ? (
        <p className={sectionListEmptyClass}>{emptyText}</p>
      ) : (
        <ol ref={list} className={sectionListItemsClass}>
          {items.map((item, index) => (
            <SectionRow
              key={item.id}
              item={item}
              index={index}
              isLast={index === items.length - 1}
              isOpen={openIds.includes(item.id)}
              said={said}
              labels={{
                up: moveUpLabel(index + 1),
                down: moveDownLabel(index + 1),
                more: moreLabel(index + 1),
                drag: dragLabel(index + 1),
                ...(stepLabels !== undefined && { previous: stepLabels.previous, next: stepLabels.next, position: stepLabels.position(index + 1, items.length) }),
              }}
            />
          ))}
        </ol>
      )}
      {errorMessage !== undefined && <p className={sectionListErrorClass}>{errorMessage}</p>}
      <div className={sectionListAddClass}>
        <Button variant="secondary" size="sm" icon={Plus} isDisabled={isFull} onPress={onAdd}>
          {addLabel}
        </Button>
      </div>
    </div>
  );
}

/** What a dragged section is carried as. Only a section of a list like this one is taken. */
const SECTION = 'application/x-velocity-cms-section';

/** What every row calls: the same from one drawing to the next. */
interface RowCalls {
  /** The id of every section, in order, as the list is now. */
  readonly ids: () => readonly string[];
  readonly openChange: (id: string, isOpen: boolean) => void;
  readonly move: (from: number, to: number) => void;
  readonly act: (id: string, action: string) => void;
  /** Opens the section at this place, counted from 0, as the next one worked on. */
  readonly step: (to: number) => void;
}

interface SectionRowProps {
  readonly item: SectionListItem;
  readonly index: number;
  readonly isLast: boolean;
  readonly isOpen: boolean;
  readonly said: RowCalls;
  /** The names of its buttons, and where it is when it steps to the next. */
  readonly labels: RowLabels;
}

interface RowLabels {
  readonly up: string;
  readonly down: string;
  readonly more: string;
  readonly drag: string;
  readonly previous?: string;
  readonly next?: string;
  readonly position?: string;
}

const sameActions = (one: readonly MenuAction[], other: readonly MenuAction[]): boolean =>
  one.length === other.length &&
  one.every((action, at) => {
    const twin = other[at];
    return twin !== undefined && (Object.keys(action) as (keyof MenuAction)[]).every((key) => action[key] === twin[key]) && Object.keys(twin).length === Object.keys(action).length;
  });

/**
 * A row is drawn again only when what it shows changed. A closed row's fields are not drawn, so
 * what it is given to hold (`content`) counts only while it is open.
 */
const sameRow = (before: SectionRowProps, after: SectionRowProps): boolean => {
  if (before.index !== after.index || before.isLast !== after.isLast || before.isOpen !== after.isOpen || before.said !== after.said) return false;
  const keys = new Set([...Object.keys(before.labels), ...Object.keys(after.labels)]) as Set<keyof RowLabels>;
  if ([...keys].some((key) => before.labels[key] !== after.labels[key])) return false;
  const was = before.item;
  const now = after.item;
  if (after.isOpen && was.content !== now.content) return false;
  return (
    was.id === now.id &&
    was.title === now.title &&
    was.summary === now.summary &&
    was.icon === now.icon &&
    was.tag === now.tag &&
    was.presence === now.presence &&
    was.problem === now.problem &&
    sameActions(was.actions, now.actions)
  );
};

/** One section: it is dragged by its heading, and takes a section dropped on it before or after itself. */
const SectionRow = memo(function SectionRow({ item, index, isLast, isOpen, said, labels }: SectionRowProps) {
  const { id, title, summary, icon: Icon, tag, presence, problem, content, actions } = item;
  const row = useRef<HTMLLIElement>(null);
  // Where a section held over this one would land. With the keyboard there is no "where": it takes this one's place.
  const [landing, setLanding] = useState<'before' | 'after' | 'here' | null>(null);
  const { dragProps, dragButtonProps, isDragging } = useDrag({ hasDragButton: true, getItems: () => [{ [SECTION]: id }], getAllowedDropOperations: () => ['move'] });
  const { dropProps } = useDrop({
    ref: row,
    getDropOperation: (types) => (types.has(SECTION) ? 'move' : 'cancel'),
    onDropEnter: () => setLanding((current) => current ?? 'here'),
    onDropMove: (event) => setLanding(event.y < (row.current?.offsetHeight ?? 0) / 2 ? 'before' : 'after'),
    onDropExit: () => setLanding(null),
    onDrop: (event) => {
      const where = landing;
      setLanding(null);
      const [dropped] = event.items.filter(isTextDropItem);
      void dropped?.getText(SECTION).then((moved) => {
        const from = said.ids().indexOf(moved);
        if (from === -1) return;
        const gap = where === 'before' ? index : where === 'after' ? index + 1 : from < index ? index + 1 : index;
        const to = from < gap ? gap - 1 : gap;
        if (to !== from) said.move(from, to);
      });
    },
  });
  const tone = tag === undefined ? 'default' : 'quiet';
  const Chevron = isOpen ? ChevronDown : ChevronRight;
  return (
    <li ref={row} data-section={id} {...dropProps}>
      {landing === 'before' && <div className={sectionDropLineClass} />}
      <Disclosure
        className={sectionVariants({ state: problem !== undefined ? 'problem' : landing === 'here' ? 'target' : isDragging ? 'dragging' : 'default', isOpen })}
        isExpanded={isOpen}
        onExpandedChange={(next) => said.openChange(id, next)}
      >
        {/* Open, the heading stays at the top while its fields scroll under it, so the section being worked on is always named. */}
        <div className={sectionHeaderVariants({ isOpen })} {...dragProps}>
          <AriaButton {...dragButtonProps} aria-label={labels.drag} className={sectionGripClass}>
            <GripVertical aria-hidden size={sectionIconSize} />
          </AriaButton>
          <Heading level={3} className={sectionHeadingClass}>
            <AriaButton slot="trigger" className={sectionTriggerClass}>
              <Chevron aria-hidden size={sectionIconSize} className={sectionChevronClass} />
              {Icon && (
                <span className={sectionIconVariants({ tone })}>
                  <Icon aria-hidden size={sectionIconSize} />
                </span>
              )}
              <span className={sectionTextClass}>
                <span className={sectionTitleVariants({ tone })}>{title}</span>
                {(tag !== undefined || summary !== undefined || presence !== undefined) && (
                  <span className={sectionDetailClass}>
                    {summary !== undefined && <span className={sectionSummaryClass}>{summary}</span>}
                    {tag !== undefined && <Tag>{tag}</Tag>}
                    {presence !== undefined && <Tag tone="info">{presence}</Tag>}
                  </span>
                )}
              </span>
            </AriaButton>
          </Heading>
          <div className={sectionActionsVariants({ isOpen })}>
            <IconButton size="sm" icon={ArrowUp} label={labels.up} isDisabled={index === 0} onPress={() => said.move(index, index - 1)} />
            <IconButton size="sm" icon={ArrowDown} label={labels.down} isDisabled={isLast} onPress={() => said.move(index, index + 1)} />
            <Menu trigger={<IconButton size="sm" icon={Ellipsis} label={labels.more} />} actions={actions} onAction={(action) => said.act(id, action)} />
          </div>
        </div>
        {problem !== undefined && !isOpen && <p className={sectionProblemClass}>{problem}</p>}
        {/* A closed section's fields are not drawn: a long page holds hundreds, and each would be drawn again with every key typed anywhere. */}
        <DisclosurePanel>
          {isOpen && <div className={sectionPanelClass}>{content}</div>}
          {isOpen && labels.previous !== undefined && labels.next !== undefined && (
            <div className={sectionStepsClass}>
              <span className={sectionPositionClass}>{labels.position}</span>
              <div className={sectionStepButtonsClass}>
                <Button variant="ghost" size="sm" icon={ChevronLeft} isDisabled={index === 0} onPress={() => said.step(index - 1)}>
                  {labels.previous}
                </Button>
                <Button variant="secondary" size="sm" icon={ChevronRight} isDisabled={isLast} onPress={() => said.step(index + 1)}>
                  {labels.next}
                </Button>
              </div>
            </div>
          )}
        </DisclosurePanel>
      </Disclosure>
      {landing === 'after' && <div className={sectionDropLineClass} />}
    </li>
  );
}, sameRow);
