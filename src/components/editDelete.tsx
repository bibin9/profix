import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/*
 * One place for Edit and Delete (27 Dec, client: "Edit always in the same position and the same colour; Delete the same").
 * Every record, in a panel or in a card, has them at the end of its heading: Edit, then Delete, each in a place of its own
 * width. A button that is not a valid step now leaves its place empty, so the other never moves.
 */

/** Where a record's Delete is shown; null where there is no heading for it (a row of a list, a form's own buttons). */
export const DeleteSlot = createContext<HTMLElement | null>(null)

export function EditDelete({ edit, remove, slot }: { edit?: ReactNode; remove?: ReactNode; slot?: (el: HTMLElement | null) => void }) {
  return <div className="ed-slots" data-testid="edit-delete">
    <span className="ed-slot ed-edit">{edit}</span>
    <span className="ed-slot ed-del" ref={slot}>{remove}</span>
  </div>
}

/** Shows Delete (and the question it asks) in the record's heading, wherever the check that offers it runs. */
export function InDeleteSlot({ children }: { children: ReactNode }) {
  const el = useContext(DeleteSlot)
  return el ? createPortal(children, el) : <>{children}</>
}
