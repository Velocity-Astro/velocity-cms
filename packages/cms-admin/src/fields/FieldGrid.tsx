import type { FieldDef } from '@velocity-astro/cms-core';
import { Grid, PresenceMark, Spotlight, Stack } from '@velocity-astro/cms-ui';
import { createContext, useContext, useRef } from 'react';
import { useFieldTypes } from '../client/queries.js';
import { useFieldControls } from './field-control.js';
import { FieldEditor } from './FieldEditor.js';

export interface FieldGridProps {
  readonly fields: readonly FieldDef[];
  /** The fields' values, by field id. */
  readonly values: Readonly<Record<string, unknown>>;
  readonly onChange: (field: FieldDef, value: unknown) => void;
  /** Where a field is in the entry, as field keys: `address.city`. */
  readonly pathOf: (field: FieldDef) => string;
  readonly problems: ReadonlyMap<string, string>;
  /**
   * How many small controls share a row. Three, unless the form is in a narrow column. Left out, a grid
   * inside another (a section's fields, a group's) takes the outer grid's, so it fits the same column.
   */
  readonly perRow?: 1 | 3;
  /**
   * Given by a form whose fields can be pointed at from elsewhere on the screen, such as the page
   * beside it: the key of the field pointed at, and `at`, which changes each time. Given even
   * while nothing is pointed at, so a field is not drawn anew the first time one is.
   */
  readonly spotlight?: { readonly key?: string | undefined; readonly at?: number | undefined };
  /**
   * Given by a form several people may have open at once: for a field's id, words that say who else
   * is at it now, and what to call when this person comes to a field. Only the entry's own fields
   * are told apart, so a grid inside another is not given it.
   */
  readonly company?: { readonly labels: Readonly<Record<string, string>>; readonly onEnter: (fieldId: string) => void };
}

/** How many small controls share a row in the grid a grid sits in, for one that does not say. */
const PerRowContext = createContext<1 | 3>(3);

/**
 * A run of fields laid out as a form: small controls that follow each other (numbers, dates,
 * choices) share a row, and everything else takes a row of its own. The order of the fields is
 * kept, so the form reads the way the content type was set up.
 */
export function FieldGrid({ fields, values, onChange, pathOf, problems, perRow: asked, spotlight, company }: FieldGridProps) {
  const inherited = useContext(PerRowContext);
  const perRow = asked ?? inherited;
  const controls = useFieldControls();
  const fieldTypes = useFieldTypes();
  const changeOf = useChangeOf(onChange);

  const isCompact = (field: FieldDef) => {
    const editor = fieldTypes.data?.find((candidate) => candidate.type === field.type)?.editor;
    return editor !== undefined && controls.has(editor) && controls.get(editor).width === 'compact';
  };
  const rows: FieldDef[][] = [];
  for (const field of fields) {
    const last = rows.at(-1);
    const [first] = last ?? [];
    if (last && first && isCompact(field) && isCompact(first) && last.length < perRow) last.push(field);
    else rows.push([field]);
  }

  const control = (field: FieldDef) => (
    <FieldEditor
      key={field.id}
      field={field}
      value={values[field.id]}
      onChange={changeOf(field)}
      path={pathOf(field)}
      problems={problems}
    />
  );
  const pointed = (field: FieldDef) =>
    spotlight === undefined ? (
      control(field)
    ) : (
      <Spotlight key={field.id} at={spotlight.key === field.key ? spotlight.at : undefined}>
        {control(field)}
      </Spotlight>
    );
  const editor = (field: FieldDef) =>
    company === undefined ? (
      pointed(field)
    ) : (
      <PresenceMark key={field.id} label={company.labels[field.id]} onEnter={() => company.onEnter(field.id)}>
        {pointed(field)}
      </PresenceMark>
    );
  return (
    <PerRowContext value={perRow}>
      <Stack gap={5}>
        {rows.map((row) => {
          const [first] = row;
          if (!first) return null;
          // A small control alone on its row still takes a third of it, not the whole width.
          return isCompact(first) && perRow > 1 ? (
            <Grid key={first.id} columns={perRow} gap={4}>
              {row.map(editor)}
            </Grid>
          ) : (
            editor(first)
          );
        })}
      </Stack>
    </PerRowContext>
  );
}

/**
 * What each field calls when it changes, the same for a field from one drawing to the next, so a
 * field nobody typed in is not drawn again. It calls the grid's `onChange` as it is at the time.
 */
function useChangeOf(onChange: FieldGridProps['onChange']): (field: FieldDef) => (value: unknown) => void {
  const latest = useRef(onChange);
  latest.current = onChange;
  const made = useRef(new WeakMap<FieldDef, (value: unknown) => void>());
  return (field) => {
    const known = made.current.get(field);
    if (known) return known;
    const change = (value: unknown) => latest.current(field, value);
    made.current.set(field, change);
    return change;
  };
}
