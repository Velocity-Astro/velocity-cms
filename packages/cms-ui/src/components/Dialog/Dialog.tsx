import type { LucideIcon } from 'lucide-react';
import { X } from 'lucide-react';
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { Dialog as AriaDialog, Heading, Modal, ModalOverlay } from 'react-aria-components';
import { Avatar } from '../Avatar/index.js';
import { IconButton } from '../IconButton/index.js';
import { Tag, type TagVariants } from '../Tag/index.js';
import {
  dialogBodyVariants,
  dialogCloseClass,
  dialogContentVariants,
  dialogDescriptionClass,
  dialogFooterEndClass,
  dialogFooterStartClass,
  dialogFooterVariants,
  dialogHeaderVariants,
  dialogHeadingClass,
  dialogIconClass,
  dialogKickerClass,
  dialogOverlayVariants,
  dialogTitleRowClass,
  dialogTitleVariants,
  dialogVariants,
  type DialogVariants,
} from './Dialog.variants.js';

export interface DialogProps extends DialogVariants {
  readonly isOpen: boolean;
  /** Called when the dialog asks to close: Escape, a press outside, or its close button. */
  readonly onOpenChange: (isOpen: boolean) => void;
  /** Called once the dialog has closed and finished leaving the page. The moment to forget what it showed. */
  readonly onClosed?: () => void;
  /** Names the dialog for everyone. */
  readonly title: string;
  /** A few words over the title that say where it belongs, such as the form a submission came through. */
  readonly kicker?: string;
  /** One line under the title: an email address, a size, what the panel is for. */
  readonly description?: string;
  /** A Lucide icon on a tile before the title, for what the dialog is about. Decoration only. */
  readonly icon?: LucideIcon;
  /** A person before the title, shown by their photo or initials, in place of an icon. */
  readonly person?: { readonly name: string; readonly src?: string | undefined };
  /** A state beside the title, such as New or Spam. */
  readonly status?: { readonly label: string; readonly tone?: TagVariants['tone'] };
  readonly children: ReactNode;
  /** The dialog's buttons, main action last. */
  readonly footer?: ReactNode;
  /** A button that stands apart at the start of the footer, away from the main ones: Delete, Remove. */
  readonly footerStart?: ReactNode;
  /** The name of the close button, such as "Close". Leave out to have no close button. */
  readonly closeLabel?: string;
  /** `alertdialog` interrupts with something that needs an answer, and cannot be dismissed by pressing outside. */
  readonly role?: 'dialog' | 'alertdialog';
}

/** A window over the page that must be dealt with before going back to it. */
export function Dialog({
  isOpen,
  onOpenChange,
  onClosed,
  title,
  kicker,
  description,
  icon: Icon,
  person,
  status,
  children,
  footer,
  footerStart,
  closeLabel,
  role = 'dialog',
  size,
  placement,
}: DialogProps) {
  // React Aria keeps the dialog on the page until it has finished leaving. When its element
  // goes while the dialog is closed, it has left.
  const latest = useRef({ isOpen, onClosed });
  useEffect(() => {
    latest.current = { isOpen, onClosed };
  });
  const left = useCallback(
    () => () => {
      if (!latest.current.isOpen) latest.current.onClosed?.();
    },
    [],
  );
  return (
    <ModalOverlay
      ref={left}
      className={dialogOverlayVariants({ placement })}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      isDismissable={role === 'dialog'}
    >
      <Modal className={dialogVariants({ size, placement })}>
        <AriaDialog className={dialogContentVariants({ placement })} role={role}>
          {({ close }) => (
            <>
              <div className={dialogHeaderVariants({ placement })}>
                {person !== undefined ? (
                  <Avatar name={person.name} src={person.src} size="md" />
                ) : (
                  Icon !== undefined && (
                    <span className={dialogIconClass}>
                      <Icon aria-hidden size={22} />
                    </span>
                  )
                )}
                <div className={dialogHeadingClass}>
                  {kicker !== undefined && <p className={dialogKickerClass}>{kicker}</p>}
                  <div className={dialogTitleRowClass}>
                    <Heading slot="title" className={dialogTitleVariants({ placement })}>
                      {title}
                    </Heading>
                    {status !== undefined && <Tag tone={status.tone}>{status.label}</Tag>}
                  </div>
                  {description !== undefined && <p className={dialogDescriptionClass}>{description}</p>}
                </div>
                {closeLabel !== undefined && (
                  <span className={dialogCloseClass}>
                    <IconButton label={closeLabel} icon={X} size="sm" onPress={close} />
                  </span>
                )}
              </div>
              <div className={dialogBodyVariants({ placement })}>{children}</div>
              {(footer !== undefined || footerStart !== undefined) && (
                <div className={dialogFooterVariants({ placement })}>
                  {footerStart !== undefined && <div className={dialogFooterStartClass}>{footerStart}</div>}
                  {footer !== undefined && <div className={dialogFooterEndClass}>{footer}</div>}
                </div>
              )}
            </>
          )}
        </AriaDialog>
      </Modal>
    </ModalOverlay>
  );
}
