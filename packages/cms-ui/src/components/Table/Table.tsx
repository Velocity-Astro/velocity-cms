import { ArrowDown, ArrowUp, Check, Minus } from "lucide-react";
import type { ReactNode } from "react";
import {
  Cell,
  Checkbox,
  Column,
  Row,
  Table as AriaTable,
  TableBody,
  TableHeader,
} from "react-aria-components";
import {
  tableCellVariants,
  tableCheckboxBoxClass,
  tableCheckboxClass,
  tableCheckboxIconSize,
  tableClass,
  tableSelectColumnClass,
  tableColumnLabelClass,
  tableColumnVariants,
  tableEmptyClass,
  tableFrameVariants,
  tableRowClass,
  tableSortIconSize,
} from "./Table.variants.js";

export interface TableColumn {
  readonly id: string;
  /** The column's heading. */
  readonly label: string;
  /** `end` for numbers and amounts, so their digits line up. */
  readonly align?: "start" | "end";
  readonly isSortable?: boolean;
  /**
   * Left out on a narrow window (below `md`), where there is room for the main columns only.
   * Never the first column, which names each row.
   */
  readonly isSecondary?: boolean;
}

export interface TableRow {
  readonly id: string;
  /** What to show in each column, by column id. */
  readonly cells: Readonly<Record<string, ReactNode>>;
}

export interface TableSort {
  readonly column: string;
  readonly direction: "ascending" | "descending";
}

export interface TableProps {
  /** Names the table for screen readers, such as "Listings". */
  readonly label: string;
  /** The first column names each row. */
  readonly columns: readonly TableColumn[];
  readonly rows: readonly TableRow[];
  /** Called when a row is pressed or Enter is pressed on it. */
  readonly onRowAction?: (id: string) => void;
  /** How the rows are sorted. The table shows it; the screen does the sorting. */
  readonly sort?: TableSort;
  readonly onSortChange?: (sort: TableSort) => void;
  /** Shown instead of rows when there are none. */
  readonly empty?: ReactNode;
  /** `none` inside a `Card` with `isFlush`, which frames it already. */
  readonly frame?: 'card' | 'none';
  /**
   * The rows ticked, by id, for a screen that acts on many at once. Given with
   * `onSelectionChange`, each row gets a box to tick, and the heading one that ticks them all.
   * While none is ticked a press opens a row; once some are, a press ticks it.
   */
  readonly selected?: readonly string[];
  readonly onSelectionChange?: (ids: string[]) => void;
}

/** The box that ticks a row, or every row from the heading. Its name comes from React Aria, in the reader's language. */
function SelectBox() {
  return (
    <Checkbox slot="selection" className={tableCheckboxClass}>
      {(state) => (
        <span className={tableCheckboxBoxClass}>
          {state.isIndeterminate ? <Minus aria-hidden size={tableCheckboxIconSize} /> : state.isSelected && <Check aria-hidden size={tableCheckboxIconSize} />}
        </span>
      )}
    </Checkbox>
  );
}

/** Rows of the same kind of thing, with a heading for each column. */
export function Table({
  label,
  columns,
  rows,
  onRowAction,
  sort,
  onSortChange,
  empty,
  frame = 'card',
  selected,
  onSelectionChange,
}: TableProps) {
  const isSelecting = selected !== undefined && onSelectionChange !== undefined;
  return (
    <div className={tableFrameVariants({ frame })}>
      <AriaTable
        aria-label={label}
        className={tableClass}
        {...(sort && { sortDescriptor: sort })}
        {...(onSortChange && {
          onSortChange: (next) =>
            onSortChange({
              column: String(next.column),
              direction: next.direction,
            }),
        })}
        {...(onRowAction && { onRowAction: (key) => onRowAction(String(key)) })}
        {...(isSelecting && {
          selectionMode: "multiple" as const,
          // With none ticked, pressing a row opens it; once some are, it ticks it.
          selectionBehavior: "toggle" as const,
          selectedKeys: new Set(selected),
          onSelectionChange: (keys: "all" | Set<string | number>) => onSelectionChange(keys === "all" ? rows.map((row) => row.id) : [...keys].map(String)),
        })}
      >
        <TableHeader>
          {isSelecting && (
            <Column className={tableSelectColumnClass}>
              <SelectBox />
            </Column>
          )}
          {columns.map((column, index) => (
            <Column
              key={column.id}
              id={column.id}
              className={tableColumnVariants({ align: column.align, isSecondary: index > 0 && column.isSecondary === true })}
              isRowHeader={index === 0}
              allowsSorting={column.isSortable ?? false}
              textValue={column.label}
            >
              {(state) => (
                <span className={tableColumnLabelClass}>
                  {column.label}
                  {state.sortDirection === "ascending" && (
                    <ArrowUp aria-hidden size={tableSortIconSize} />
                  )}
                  {state.sortDirection === "descending" && (
                    <ArrowDown aria-hidden size={tableSortIconSize} />
                  )}
                </span>
              )}
            </Column>
          ))}
        </TableHeader>
        <TableBody
          renderEmptyState={() => (
            <div className={tableEmptyClass}>{empty}</div>
          )}
        >
          {rows.map((row) => (
            <Row key={row.id} id={row.id} className={tableRowClass}>
              {isSelecting && (
                <Cell className={tableCellVariants({ isSelect: true })}>
                  <SelectBox />
                </Cell>
              )}
              {columns.map((column, index) => (
                <Cell
                  key={column.id}
                  className={tableCellVariants({ align: column.align, isSecondary: index > 0 && column.isSecondary === true })}
                >
                  {row.cells[column.id]}
                </Cell>
              ))}
            </Row>
          ))}
        </TableBody>
      </AriaTable>
    </div>
  );
}
