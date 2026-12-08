import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  AddRowsComponentProps,
  Cell,
  Column,
  ContextMenuItem,
  ContextMenuComponentProps,
  DataSheetGridProps,
  DataSheetGridRef,
  Operation,
  Selection,
} from '../types'
import { useColumnWidths } from '../hooks/useColumnWidths'
import { useResizeDetector } from 'react-resize-detector'
import { useColumns } from '../hooks/useColumns'
import { useEdges } from '../hooks/useEdges'
import { useDeepEqualState } from '../hooks/useDeepEqualState'
import { useDocumentEventListener } from '../hooks/useDocumentEventListener'
import { useGetBoundingClientRect } from '../hooks/useGetBoundingClientRect'
import { AddRows } from './AddRows'
import { useDebounceState } from '../hooks/useDebounceState'
import deepEqual from 'fast-deep-equal'
import { ContextMenu } from './ContextMenu'
import {
  encodeHtml,
  isPrintableUnicode,
  parseTextHtmlData,
  parseTextPlainData,
} from '../utils/copyPasting'
import {
  getCell,
  getCellWithId,
  getSelection,
  getSelectionWithId,
} from '../utils/typeCheck'
import { getAllTabbableElements } from '../utils/tab'
import { Grid } from './Grid'
import { SelectionRect } from './SelectionRect'
import { useRowHeights } from '../hooks/useRowHeights'

const DEFAULT_DATA: any[] = []
const DEFAULT_COLUMNS: Column<any, any, any>[] = []
const DEFAULT_CREATE_ROW: DataSheetGridProps<any>['createRow'] = () => ({})
const DEFAULT_EMPTY_CALLBACK: () => void = () => null
const DEFAULT_DUPLICATE_ROW: DataSheetGridProps<any>['duplicateRow'] = ({
  rowData,
}) => ({ ...rowData })

type ScrollBehavior = {
  doNotScrollX?: boolean
  doNotScrollY?: boolean
}

// eslint-disable-next-line react/display-name
export const DataSheetGrid = React.memo(
  React.forwardRef<DataSheetGridRef, DataSheetGridProps<any>>(
    <T extends any>(
      {
        value: data = DEFAULT_DATA,
        className,
        style,
        height: maxHeight = 400,
        onChange = DEFAULT_EMPTY_CALLBACK,
        columns: rawColumns = DEFAULT_COLUMNS,
        rowHeight = 20,
        headerRowHeight = typeof rowHeight === 'number' ? rowHeight : 40,
        gutterColumn,
        stickyRightColumn,
        stickyFirstColumn = false,
        rowKey,
  addRowsComponent: AddRowsComponent = AddRows as (props: AddRowsComponentProps & { onAddClick?: (count: number) => void }) => React.ReactElement | null,
        createRow = DEFAULT_CREATE_ROW as () => T,
        autoAddRow = false,
        lockRows = false,
        disableExpandSelection = false,
        disableSmartDelete = false,
        duplicateRow = DEFAULT_DUPLICATE_ROW,
        contextMenuComponent: ContextMenuComponent = ContextMenu as (props: ContextMenuComponentProps) => React.ReactElement | null,
        disableContextMenu: disableContextMenuRaw = false,
        onFocus = DEFAULT_EMPTY_CALLBACK,
        onBlur = DEFAULT_EMPTY_CALLBACK,
        onActiveCellChange = DEFAULT_EMPTY_CALLBACK,
        onSelectionChange = DEFAULT_EMPTY_CALLBACK,
        rowClassName,
        cellClassName,
        onScroll,
  onOpenLineInEditor,
  onAddRows,
  addRowsButtonVisible = true,
  addRowsButtonText,
  showRowCountInput = true,
      }: DataSheetGridProps<T> & { onOpenLineInEditor?: (lineNumber: number, columnValue: any, columnKey: string) => void },
      ref: React.ForwardedRef<DataSheetGridRef>
    ): React.ReactElement => {
      const lastEditingCellRef = useRef<Cell | null>(null)
      const lastMouseDownCellRef = useRef<Cell | null>(null)
      const disableContextMenu = disableContextMenuRaw || lockRows
      const columns = useColumns(rawColumns, gutterColumn, stickyRightColumn)
      const hasStickyRightColumn = Boolean(stickyRightColumn)
      const innerRef = useRef<HTMLDivElement>(null)
      const outerRef = useRef<HTMLDivElement>(null)
      const scrollbarEditorRef = useRef<HTMLElement | null>(null)
      const beforeTabIndexRef = useRef<HTMLDivElement>(null)
      const afterTabIndexRef = useRef<HTMLDivElement>(null)
      // ponytail: only the first data column can freeze; extend the API when more pinned columns are needed.
      const [scrollLeft, setScrollLeft] = useState(0)
      const handleScroll = useCallback<React.UIEventHandler<HTMLDivElement>>(
        (event) => {
          if (stickyFirstColumn) setScrollLeft(event.currentTarget.scrollLeft)
          onScroll?.(event)
        },
        [stickyFirstColumn, onScroll]
      )
      useLayoutEffect(() => {
        if (stickyFirstColumn && outerRef.current)
          setScrollLeft(outerRef.current.scrollLeft)
      }, [stickyFirstColumn])

      // Default value is 1 for the border
      const [heightDiff, setHeightDiff] = useDebounceState(1, 100)

      const { getRowSize, totalSize, getRowIndex } = useRowHeights({
        value: data,
        rowHeight,
      })

      // Height of the list (including scrollbars and borders) to display
      const displayHeight = Math.min(
        maxHeight,
        headerRowHeight + totalSize(maxHeight) + heightDiff
      )

      // Width and height of the scrollable area
      const { width, height } = useResizeDetector({
        targetRef: outerRef,
        refreshMode: 'throttle',
        refreshRate: 100,
      })

      setHeightDiff(height ? displayHeight - height : 0)

      const edges = useEdges(outerRef, width, height)

      const {
        fullWidth,
        totalWidth: contentWidth,
        columnWidths,
        columnRights,
      } = useColumnWidths(columns, width, stickyFirstColumn)

      // x,y coordinates of the right click
      const [contextMenu, setContextMenu] = useState<{
        x: number
        y: number
        cursorIndex: Cell | null
        rowIndex?: number
      } | null>(null)

      // Items of the context menu
      const [contextMenuItems, setContextMenuItems] = useState<ContextMenuItem[]>([])

      // Listen for custom row context menu event
      useEffect(() => {
        const handler = (e: any) => {
          const mouseEvent = e.detail.event as MouseEvent
          mouseEvent.preventDefault()
          // Find row index from mouse position
          const innerRect = innerRef.current?.getBoundingClientRect()
          if (!innerRect) return
          const y = mouseEvent.clientY - innerRect.top
          const rowIndex = getRowIndex(y - headerRowHeight)
          if (rowIndex < 0 || rowIndex >= data.length) return
          setContextMenu({
            x: mouseEvent.clientX,
            y: mouseEvent.clientY,
            cursorIndex: null,
            rowIndex,
          })
          setContextMenuItems([
            {
              type: 'OPEN_LINE_EDITOR',
              label: 'Open line in Editor',
              rowIndex,
              action: () => {
                if (!onOpenLineInEditor) return
                const rowData = data[rowIndex]
                let columnKey = ''
                let columnValue: any = undefined
                if (rowData && typeof rowData === 'object') {
                  const keys = Object.keys(rowData)
                  if (keys.length > 0) {
                    columnKey = keys[0]
                    columnValue = (rowData as Record<string, any>)[columnKey]
                  }
                }
                onOpenLineInEditor(rowIndex + 1, columnValue, columnKey)
              },
            },
            // ...add other row actions here if needed
          ])
        }
        window.addEventListener('dsg-row-contextmenu', handler)
        return () => window.removeEventListener('dsg-row-contextmenu', handler)
      }, [data, getRowIndex, headerRowHeight, onOpenLineInEditor])

      // True when the active cell is being edited
      const [editing, setEditing] = useState(false)

      // Number of rows the user is expanding the selection by, always a number, even when not expanding selection
      const [expandSelectionRowsCount, setExpandSelectionRowsCount] =
        useState<number>(0)

      // When not null, represents the index of the row from which we are expanding
      const [
        expandingSelectionFromRowIndex,
        setExpandingSelectionFromRowIndex,
      ] = useState<number | null>(null)

      // Highlighted cell, null when not focused
      const [activeCell, setActiveCell] = useDeepEqualState<
        (Cell & ScrollBehavior) | null
      >(null)

      // The selection cell and the active cell are the two corners of the selection, null when nothing is selected
      const [selectionCell, setSelectionCell] = useDeepEqualState<
        (Cell & ScrollBehavior) | null
      >(null)

      // Min and max of the current selection (rectangle defined by the active cell and the selection cell), null when nothing is selected
      const selection = useMemo<Selection | null>(
        () =>
          activeCell &&
          selectionCell && {
            min: {
              col: Math.min(activeCell.col, selectionCell.col),
              row: Math.min(activeCell.row, selectionCell.row),
            },
            max: {
              col: Math.max(activeCell.col, selectionCell.col),
              row: Math.max(activeCell.row, selectionCell.row),
            },
          },
        [activeCell, selectionCell]
      )

      // Behavior of the selection when the user drags the mouse around
      const [selectionMode, setSelectionMode] = useDeepEqualState({
        // True when the position of the cursor should impact the columns of the selection
        columns: false,
        // True when the position of the cursor should impact the rows of the selection
        rows: false,
        // True when the user is dragging the mouse around to select
        active: false,
      })

      // Same as expandSelectionRowsCount but is null when we should not be able to expand the selection
      const expandSelection =
        disableExpandSelection ||
        editing ||
        selectionMode.active ||
        activeCell?.row === data?.length - 1 ||
        selection?.max.row === data?.length - 1 ||
        (activeCell &&
          columns
            .slice(
              (selection?.min.col ?? activeCell.col) + 1,
              (selection?.max.col ?? activeCell.col) + 2
            )
            .every((column) => column.disabled === true))
          ? null
          : expandSelectionRowsCount

      const getInnerBoundingClientRect = useGetBoundingClientRect(innerRef)
      const getOuterBoundingClientRect = useGetBoundingClientRect(outerRef)

      // Blur any element on focusing the grid
      useEffect(() => {
        const focused = document.activeElement as HTMLElement
        const cellEditor = innerRef.current?.contains(focused) &&
          focused.closest('.dsg-cell:not(.dsg-cell-header)')
        if (activeCell !== null && !cellEditor) {
          focused.blur()
          window.getSelection()?.removeAllRanges()
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [activeCell !== null])

      // Extract the coordinates of the cursor from a mouse event
      const getCursorIndex = useCallback(
        (
          event: MouseEvent,
          force: boolean = false,
          includeSticky: boolean = false
        ): Cell | null => {
          const innerBoundingClientRect = getInnerBoundingClientRect(force)
          const outerBoundingClientRect =
            (includeSticky || stickyFirstColumn) &&
            getOuterBoundingClientRect(force)

          if (innerBoundingClientRect && columnRights && columnWidths) {
            let x = event.clientX - innerBoundingClientRect.left
            let y = event.clientY - innerBoundingClientRect.top

            if (outerBoundingClientRect) {
              if (
                includeSticky &&
                event.clientY - outerBoundingClientRect.top <= headerRowHeight
              ) {
                y = 0
              }

              const viewportX = event.clientX - outerBoundingClientRect.left
              if (
                stickyFirstColumn &&
                viewportX < columnWidths[0] + (columnWidths[1] || 0)
              ) {
                x = viewportX
              }
              if (includeSticky && viewportX <= columnWidths[0]) {
                x = 0
              }

              if (
                hasStickyRightColumn &&
                outerBoundingClientRect.right - event.clientX <=
                  columnWidths[columnWidths.length - 1]
              ) {
                x = columnRights[columnRights.length - 2] + 1
              }
            }

            return {
              col: columnRights.findIndex((right) => x < right) - 1,
              row: getRowIndex(y - headerRowHeight),
            }
          }

          return null
        },
        [
          columnRights,
          columnWidths,
          data.length,
          getInnerBoundingClientRect,
          getOuterBoundingClientRect,
          headerRowHeight,
          hasStickyRightColumn,
          getRowIndex,
          stickyFirstColumn,
        ]
      )

      const dataRef = useRef(data)
      dataRef.current = data

      const isCellDisabled = useCallback(
        (cell: Cell): boolean => {
          const disabled = columns[cell.col + 1].disabled

          return Boolean(
            typeof disabled === 'function'
              ? disabled({
                  rowData: dataRef.current[cell.row],
                  rowIndex: cell.row,
                })
              : disabled
          )
        },
        [columns]
      )

      const insertRowAfter = useCallback(
        (row: number, count = 1) => {
          if (lockRows) {
            return
          }

          setSelectionCell(null)
          setEditing(false)

          onChange(
            [
              ...dataRef.current.slice(0, row + 1),
              ...new Array(count).fill(0).map(createRow),
              ...dataRef.current.slice(row + 1),
            ],
            [
              {
                type: 'CREATE',
                fromRowIndex: row + 1,
                toRowIndex: row + 1 + count,
              },
            ]
          )
          setActiveCell((a) => ({
            col: a?.col || 0,
            row: row + count,
            doNotScrollX: true,
          }))
        },
        [createRow, lockRows, onChange, setActiveCell, setSelectionCell]
      )

      const duplicateRows = useCallback(
        (rowMin: number, rowMax: number = rowMin) => {
          if (lockRows) {
            return
          }

          onChange(
            [
              ...dataRef.current.slice(0, rowMax + 1),
              ...dataRef.current
                .slice(rowMin, rowMax + 1)
                .map((rowData, i) =>
                  duplicateRow({ rowData, rowIndex: i + rowMin })
                ),
              ...dataRef.current.slice(rowMax + 1),
            ],
            [
              {
                type: 'CREATE',
                fromRowIndex: rowMax + 1,
                toRowIndex: rowMax + 2 + rowMax - rowMin,
              },
            ]
          )
          setActiveCell({ col: 0, row: rowMax + 1, doNotScrollX: true })
          setSelectionCell({
            col: columns.length - (hasStickyRightColumn ? 3 : 2),
            row: 2 * rowMax - rowMin + 1,
            doNotScrollX: true,
          })
          setEditing(false)
        },
        [
          columns.length,
          duplicateRow,
          lockRows,
          onChange,
          setActiveCell,
          setSelectionCell,
          hasStickyRightColumn,
        ]
      )

      // Scroll to any given cell making sure it is in view
      const scrollTo = useCallback(
        (cell: Cell & ScrollBehavior) => {
          if (!height || !width) {
            return
          }

          if (!cell.doNotScrollY) {
            // Align top
            const topMax = getRowSize(cell.row).top
            // Align bottom
            const topMin =
              getRowSize(cell.row).top +
              getRowSize(cell.row).height +
              headerRowHeight -
              height +
              1
            // eslint-disable-next-line @typescript-eslint/ban-ts-comment
            // @ts-ignore
            const scrollTop = outerRef.current!.scrollTop

            if (scrollTop > topMax) {
              outerRef.current!.scrollTop = topMax
            } else if (scrollTop < topMin) {
              outerRef.current!.scrollTop = topMin
            }
          }

          if (
            columnRights &&
            columnWidths &&
            outerRef.current &&
            !cell.doNotScrollX &&
            !(stickyFirstColumn && cell.col === 0)
          ) {
            // Align left
            const leftMax =
              columnRights[cell.col] -
              columnWidths[0] -
              (stickyFirstColumn ? columnWidths[1] || 0 : 0)
            // Align right
            const leftMin =
              columnRights[cell.col] +
              columnWidths[cell.col + 1] +
              (hasStickyRightColumn
                ? columnWidths[columnWidths.length - 1]
                : 0) -
              width +
              1

            const scrollLeft = outerRef.current.scrollLeft

            if (scrollLeft > leftMax) {
              outerRef.current.scrollLeft = leftMax
            } else if (scrollLeft < leftMin) {
              outerRef.current.scrollLeft = leftMin
            }
          }
        },
        [
          height,
          width,
          headerRowHeight,
          columnRights,
          columnWidths,
          getRowSize,
          stickyFirstColumn,
          hasStickyRightColumn,
        ]
      )

      // A presentation toggle must not scroll an existing selection back into view.
      const previousStickyFirstColumn = useRef(stickyFirstColumn)
      // Scroll to the selectionCell cell when it changes
      useEffect(() => {
        if (
          selectionCell &&
          previousStickyFirstColumn.current === stickyFirstColumn
        ) {
          scrollTo(selectionCell)
        }
      }, [selectionCell, scrollTo, stickyFirstColumn])

      // Scroll to the active cell when it changes
      useEffect(() => {
        if (
          activeCell &&
          previousStickyFirstColumn.current === stickyFirstColumn
        ) {
          scrollTo(activeCell)
        }
      }, [activeCell, scrollTo, stickyFirstColumn])
      useEffect(() => {
        previousStickyFirstColumn.current = stickyFirstColumn
      }, [stickyFirstColumn])

      const setRowData = useCallback(
        (rowIndex: number, item: T) => {
          onChange(
            [
              ...dataRef.current?.slice(0, rowIndex),
              item,
              ...dataRef.current?.slice(rowIndex + 1),
            ],
            [
              {
                type: 'UPDATE',
                fromRowIndex: rowIndex,
                toRowIndex: rowIndex + 1,
              },
            ]
          )
        },
        [onChange]
      )

      const deleteRows = useCallback(
        (rowMin: number, rowMax: number = rowMin) => {
          if (lockRows) {
            return
          }

          setEditing(false)
          setActiveCell((a) => {
            const row = Math.min(
              dataRef.current.length - 2 - rowMax + rowMin,
              rowMin
            )

            if (row < 0) {
              return null
            }

            return a && { col: a.col, row }
          })
          setSelectionCell(null)
          onChange(
            [
              ...dataRef.current.slice(0, rowMin),
              ...dataRef.current.slice(rowMax + 1),
            ],
            [
              {
                type: 'DELETE',
                fromRowIndex: rowMin,
                toRowIndex: rowMax + 1,
              },
            ]
          )
        },
        [lockRows, onChange, setActiveCell, setSelectionCell]
      )

      const deleteSelection = useCallback(
        (_smartDelete = true) => {
          const smartDelete = _smartDelete && !disableSmartDelete
          if (!activeCell) {
            return
          }

          const min: Cell = selection?.min || activeCell
          const max: Cell = selection?.max || activeCell

          if (
            data
              .slice(min.row, max.row + 1)
              .every((rowData, i) =>
                columns.every((column) =>
                  column.isCellEmpty({ rowData, rowIndex: i + min.row })
                )
              )
          ) {
            if (smartDelete) {
              deleteRows(min.row, max.row)
            }
            return
          }

          const newData = [...data]

          for (let row = min.row; row <= max.row; ++row) {
            for (let col = min.col; col <= max.col; ++col) {
              if (!isCellDisabled({ col, row })) {
                const { deleteValue = ({ rowData }) => rowData } =
                  columns[col + 1]
                newData[row] = deleteValue({
                  rowData: newData[row],
                  rowIndex: row,
                })
              }
            }
          }

          if (smartDelete && deepEqual(newData, data)) {
            setActiveCell({ col: 0, row: min.row, doNotScrollX: true })
            setSelectionCell({
              col: columns.length - (hasStickyRightColumn ? 3 : 2),
              row: max.row,
              doNotScrollX: true,
            })
            return
          }

          onChange(newData, [
            {
              type: 'UPDATE',
              fromRowIndex: min.row,
              toRowIndex: max.row + 1,
            },
          ])
        },
        [
          activeCell,
          columns,
          data,
          deleteRows,
          isCellDisabled,
          onChange,
          selection?.max,
          selection?.min,
          setActiveCell,
          setSelectionCell,
          hasStickyRightColumn,
        ]
      )

      const stopEditing = useCallback(
        ({ nextRow = true } = {}) => {
          if (activeCell?.row === dataRef.current.length - 1) {
            if (nextRow && autoAddRow) {
              insertRowAfter(activeCell.row)
            } else {
              setEditing(false)
            }
          } else {
            setEditing(false)

            if (nextRow) {
              setActiveCell((a) => a && { col: a.col, row: a.row + 1 })
            }
          }
        },
        [activeCell?.row, autoAddRow, insertRowAfter, setActiveCell]
      )

      const onCopy = useCallback(
        async (event?: ClipboardEvent) => {
          if (!editing && activeCell) {
            const copyData: Array<Array<number | string | null>> = []

            const min: Cell = selection?.min || activeCell
            const max: Cell = selection?.max || activeCell

            for (let row = min.row; row <= max.row; ++row) {
              copyData.push([])

              for (let col = min.col; col <= max.col; ++col) {
                const { copyValue = () => null } = columns[col + 1]
                copyData[row - min.row].push(
                  copyValue({ rowData: data[row], rowIndex: row })
                )
              }
            }

            const textPlain = copyData.map((row) => row.join('\t')).join('\n')
            const textHtml = `<table>${copyData
              .map(
                (row) =>
                  `<tr>${row
                    .map(
                      (cell) =>
                        `<td>${encodeHtml(String(cell ?? '')).replace(
                          /\n/g,
                          '<br/>'
                        )}</td>`
                    )
                    .join('')}</tr>`
              )
              .join('')}</table>`

            if (event !== undefined) {
              event.clipboardData?.setData('text/plain', textPlain)
              event.clipboardData?.setData('text/html', textHtml)
              event.preventDefault()
              return
            }

            let success = false
            if (navigator.clipboard.write !== undefined) {
              const textBlob = new Blob([textPlain], {
                type: 'text/plain',
              })
              const htmlBlob = new Blob([textHtml], { type: 'text/html' })
              const clipboardData = [
                new ClipboardItem({
                  'text/plain': textBlob,
                  'text/html': htmlBlob,
                }),
              ]
              await navigator.clipboard.write(clipboardData).then(() => {
                success = true
              })
            } else if (navigator.clipboard.writeText !== undefined) {
              await navigator.clipboard.writeText(textPlain).then(() => {
                success = true
              })
            } else if (document.execCommand !== undefined) {
              const result = document.execCommand('copy')
              if (result) {
                success = true
              }
            }
            if (!success) {
              alert(
                'This action is unavailable in your browser, but you can still use Ctrl+C for copy or Ctrl+X for cut'
              )
            }
          }
        },
        [activeCell, columns, data, editing, selection]
      )
      useDocumentEventListener('copy', onCopy)

      const onCopyWithHeaders = useCallback(
        async () => {
          if (!editing && activeCell) {
            const copyData: Array<Array<number | string | null>> = []
            const headerData: Array<string | null> = []

            const min: Cell = selection?.min || activeCell
            const max: Cell = selection?.max || activeCell

            // Extract headers for selected columns
            for (let col = min.col; col <= max.col; ++col) {
              const columnTitle = columns[col + 1]?.title
              let headerText: string
              
              if (typeof columnTitle === 'string') {
                headerText = columnTitle
              } else if (typeof columnTitle === 'number') {
                headerText = String(columnTitle)
              } else if (columnTitle && typeof columnTitle === 'object') {
                // For React elements, try to extract text content
                try {
                  headerText = String(columnTitle)
                } catch {
                  headerText = `Column ${col + 1}`
                }
              } else {
                headerText = `Column ${col + 1}`
              }
              
              headerData.push(headerText)
            }

            // Add header row to copy data
            copyData.push(headerData)

            // Extract data for selected cells
            for (let row = min.row; row <= max.row; ++row) {
              copyData.push([])

              for (let col = min.col; col <= max.col; ++col) {
                const { copyValue = () => null } = columns[col + 1]
                copyData[row - min.row + 1].push(
                  copyValue({ rowData: data[row], rowIndex: row })
                )
              }
            }

            const textPlain = copyData.map((row) => row.join('\t')).join('\n')
            const textHtml = `<table>${copyData
              .map(
                (row, index) =>
                  `<tr>${row
                    .map(
                      (cell) =>
                        `<t${index === 0 ? 'h' : 'd'}>${encodeHtml(String(cell ?? '')).replace(
                          /\n/g,
                          '<br/>'
                        )}</t${index === 0 ? 'h' : 'd'}>`
                    )
                    .join('')}</tr>`
              )
              .join('')}</table>`

            let success = false
            if (navigator.clipboard.write !== undefined) {
              const textBlob = new Blob([textPlain], {
                type: 'text/plain',
              })
              const htmlBlob = new Blob([textHtml], { type: 'text/html' })
              const clipboardData = [
                new ClipboardItem({
                  'text/plain': textBlob,
                  'text/html': htmlBlob,
                }),
              ]
              await navigator.clipboard.write(clipboardData).then(() => {
                success = true
              })
            } else if (navigator.clipboard.writeText !== undefined) {
              await navigator.clipboard.writeText(textPlain).then(() => {
                success = true
              })
            } else if (document.execCommand !== undefined) {
              const result = document.execCommand('copy')
              if (result) {
                success = true
              }
            }
            if (!success) {
              alert(
                'This action is unavailable in your browser, but you can still use Ctrl+C for copy or Ctrl+X for cut'
              )
            }
          }
        },
        [activeCell, columns, data, editing, selection]
      )

      const onCut = useCallback(
        (event?: ClipboardEvent) => {
          if (!editing && activeCell) {
            onCopy(event)
            deleteSelection(false)
          }
        },
        [activeCell, deleteSelection, editing, onCopy]
      )
      useDocumentEventListener('cut', onCut)

      const applyPasteDataToDatasheet = useCallback(
        async (pasteData: string[][]) => {
          if (!editing && activeCell) {
            const min: Cell = selection?.min || activeCell
            const max: Cell = selection?.max || activeCell

            const results = await Promise.all(
              pasteData[0].map((_, columnIndex) => {
                const prePasteValues =
                  columns[min.col + columnIndex + 1]?.prePasteValues

                const values = pasteData.map((row) => row[columnIndex])
                return prePasteValues?.(values) ?? values
              })
            )

            pasteData = pasteData.map((_, rowIndex) =>
              results.map((column) => column[rowIndex])
            )

            // Paste single row
          // Paste single row
          if (pasteData.length === 1) {
            const newData = [...data]

            for (
              let columnIndex = 0;
              columnIndex < pasteData[0].length;
              columnIndex++
            ) {
              const pasteValue =
                columns[min.col + columnIndex + 1]?.pasteValue

              if (pasteValue) {
                for (
                  let rowIndex = min.row;
                  rowIndex <= max.row;
                  rowIndex++
                ) {
                  if (
                    !isCellDisabled({
                      col: columnIndex + min.col,
                      row: rowIndex,
                    })
                  ) {
                    newData[rowIndex] = await pasteValue({
                      rowData: newData[rowIndex],
                      value: pasteData[0][columnIndex],
                      rowIndex,
                    })
                  }
                }
              }
            }

            onChange(newData, [
              {
                type: 'UPDATE',
                fromRowIndex: min.row,
                toRowIndex: max.row + 1,
              },
            ])
            setActiveCell({ col: min.col, row: min.row })
            setSelectionCell({
              col: Math.min(
                min.col + pasteData[0].length - 1,
                columns.length - (hasStickyRightColumn ? 3 : 2)
              ),
              row: max.row,
            })
          } else {
            // Paste multiple rows
            let newData = [...data]
            const missingRows = min.row + pasteData.length - data.length

            if (missingRows > 0) {
              if (!lockRows) {
                newData = [
                  ...newData,
                  ...new Array(missingRows).fill(0).map(() => createRow()),
                ]
              } else {
                pasteData.splice(pasteData.length - missingRows, missingRows)
              }
            }

            for (
              let columnIndex = 0;
              columnIndex < pasteData[0].length &&
              min.col + columnIndex <
                columns.length - (hasStickyRightColumn ? 2 : 1);
              columnIndex++
            ) {
              const pasteValue =
                columns[min.col + columnIndex + 1]?.pasteValue

              if (pasteValue) {
                for (
                  let rowIndex = 0;
                  rowIndex < pasteData.length;
                  rowIndex++
                ) {
                  if (
                    !isCellDisabled({
                      col: min.col + columnIndex,
                      row: min.row + rowIndex,
                    })
                  ) {
                    newData[min.row + rowIndex] = await pasteValue({
                      rowData: newData[min.row + rowIndex],
                      value: pasteData[rowIndex][columnIndex],
                      rowIndex: min.row + rowIndex,
                    })
                  }
                }
              }
            }

            const operations: Operation[] = [
              {
                type: 'UPDATE',
                fromRowIndex: min.row,
                toRowIndex:
                  min.row +
                  pasteData.length -
                  (!lockRows && missingRows > 0 ? missingRows : 0),
              },
            ]

            if (missingRows > 0 && !lockRows) {
              operations.push({
                type: 'CREATE',
                fromRowIndex: min.row + pasteData.length - missingRows,
                toRowIndex: min.row + pasteData.length,
              })
            }

            onChange(newData, operations)
            setActiveCell({ col: min.col, row: min.row })
            setSelectionCell({
              col: Math.min(
                min.col + pasteData[0].length - 1,
                columns.length - (hasStickyRightColumn ? 3 : 2)
              ),
              row: min.row + pasteData.length - 1,
            })
          }
        }
      },
      [
        activeCell,
        columns,
        createRow,
        data,
        editing,
        hasStickyRightColumn,
        isCellDisabled,
        lockRows,
        onChange,
        selection?.max,
        selection?.min,
        setActiveCell,
        setSelectionCell,
      ]
    )

    const onPaste = useCallback(
      (event: ClipboardEvent) => {
        if (activeCell && !editing) {
          let pasteData = [['']]
          if (event.clipboardData?.types.includes('text/html')) {
            pasteData = parseTextHtmlData(
              event.clipboardData?.getData('text/html')
            )
          } else if (event.clipboardData?.types.includes('text/plain')) {
            pasteData = parseTextPlainData(
              event.clipboardData?.getData('text/plain')
            )
          } else if (event.clipboardData?.types.includes('text')) {
            pasteData = parseTextPlainData(
              event.clipboardData?.getData('text')
            )
          }
          applyPasteDataToDatasheet(pasteData)
          event.preventDefault()
        }
      },
      [activeCell, applyPasteDataToDatasheet, editing]
    )

    useDocumentEventListener('paste', onPaste)

    const onMouseDown = useCallback(
      (event: MouseEvent) => {
        scrollbarEditorRef.current = null
        if (contextMenu && contextMenuItems.length) {
          return
        }
        // Native scrollbar presses target the container, not a cell or an outside control.
        if (event.target === outerRef.current) {
          const focusedElement = document.activeElement
          if (
            editing &&
            focusedElement instanceof HTMLElement &&
            innerRef.current?.contains(focusedElement)
          ) {
            scrollbarEditorRef.current = focusedElement
          }
          return
        }

        const rightClick =
          event.button === 2 || (event.button === 0 && event.ctrlKey)
        const clickInside =
          innerRef.current?.contains(event.target as Node) || false

        // A row can resize after the first press. A double-click still belongs
        // to that original cell, even if another row moves under the pointer.
        const cursorIndex = clickInside
          ? event.detail > 1 && lastMouseDownCellRef.current
            ? lastMouseDownCellRef.current
            : getCursorIndex(event, true, true)
          : null
        lastMouseDownCellRef.current = cursorIndex

        if (
          !clickInside &&
          editing &&
          activeCell &&
          columns[activeCell.col + 1].keepFocus
        ) {
          return
        }

        if (
          event.target instanceof HTMLElement &&
          event.target.className.includes('dsg-expand-rows-indicator')
        ) {
          setExpandingSelectionFromRowIndex(
            Math.max(activeCell?.row ?? 0, selection?.max.row ?? 0)
          )
          return
        }

        const clickOnActiveCell =
          cursorIndex &&
          activeCell &&
          activeCell.col === cursorIndex.col &&
          activeCell.row === cursorIndex.row &&
          !isCellDisabled(activeCell)

        if (clickOnActiveCell && editing) {
          return
        }

        const clickOnStickyRightColumn =
          cursorIndex?.col === columns.length - 2 && hasStickyRightColumn

        const rightClickInSelection =
          rightClick &&
          selection &&
          cursorIndex &&
          cursorIndex.row >= selection.min.row &&
          cursorIndex.row <= selection.max.row &&
          cursorIndex.col >= selection.min.col &&
          cursorIndex.col <= selection.max.col

        const rightClickOnSelectedHeaders =
          rightClick &&
          selection &&
          cursorIndex &&
          cursorIndex.row === -1 &&
          cursorIndex.col >= selection.min.col &&
          cursorIndex.col <= selection.max.col

        const rightClickOnSelectedGutter =
          rightClick &&
          selection &&
          cursorIndex &&
          cursorIndex.row >= selection.min.row &&
          cursorIndex.row <= selection.max.row &&
          cursorIndex.col === -1

        const clickOnSelectedStickyRightColumn =
          clickOnStickyRightColumn &&
          selection &&
          cursorIndex &&
          cursorIndex.row >= selection.min.row &&
          cursorIndex.row <= selection.max.row

        if (rightClick && !disableContextMenu) {
          setContextMenu({
            x: event.clientX,
            y: event.clientY,
            cursorIndex: cursorIndex as Cell,
          })
        }

        if (
          (!(event.shiftKey && activeCell) || rightClick) &&
          data.length > 0
        ) {
          setActiveCell(
            cursorIndex && {
              col:
                (rightClickInSelection || rightClickOnSelectedHeaders) &&
                activeCell
                  ? activeCell.col
                  : Math.max(
                      0,
                      clickOnStickyRightColumn ? 0 : cursorIndex.col
                    ),
              row:
                (rightClickInSelection ||
                  rightClickOnSelectedGutter ||
                  clickOnSelectedStickyRightColumn) &&
                activeCell
                  ? activeCell.row
                  : Math.max(0, cursorIndex.row),
              doNotScrollX: Boolean(
                (rightClickInSelection && activeCell) ||
                  clickOnStickyRightColumn ||
                  cursorIndex.col === -1
              ),
              doNotScrollY: Boolean(
                (rightClickInSelection && activeCell) ||
                  cursorIndex.row === -1
              ),
            }
          )
        }

        const editOnFirstClick =
          cursorIndex &&
          event.button === 0 &&
          !event.shiftKey &&
          cursorIndex.row >= 0 &&
          cursorIndex.col >= 0 &&
          !clickOnStickyRightColumn &&
          columns[cursorIndex.col + 1].editOnClick &&
          !isCellDisabled(cursorIndex)
        const editCell =
          !rightClick && (clickOnActiveCell || editOnFirstClick)
            ? cursorIndex
            : null
        if (editCell) lastEditingCellRef.current = editCell

        setEditing(editCell !== null)
        setSelectionMode(
          cursorIndex && !rightClick
            ? {
                columns:
                  (cursorIndex.col !== -1 && !clickOnStickyRightColumn) ||
                  Boolean(event.shiftKey && activeCell),
                rows:
                  cursorIndex.row !== -1 ||
                  Boolean(event.shiftKey && activeCell),
                active: true,
              }
            : {
                columns: false,
                rows: false,
                active: false,
              }
        )

        if (event.shiftKey && activeCell && !rightClick) {
          setSelectionCell(
            cursorIndex && {
              col: Math.max(
                0,
                cursorIndex.col - (clickOnStickyRightColumn ? 1 : 0)
              ),
              row: Math.max(0, cursorIndex.row),
            }
          )
        } else if (!rightClickInSelection) {
          if (
            cursorIndex &&
            (cursorIndex?.col === -1 ||
              cursorIndex?.row === -1 ||
              clickOnStickyRightColumn)
          ) {
            let col = cursorIndex.col
            let row = cursorIndex.row
            let doNotScrollX = false
            let doNotScrollY = false

            if (cursorIndex.col === -1 || clickOnStickyRightColumn) {
              col = columns.length - (hasStickyRightColumn ? 3 : 2)
              doNotScrollX = true
            }

            if (cursorIndex.row === -1) {
              row = data.length - 1
              doNotScrollY = true
            }

            if (rightClickOnSelectedHeaders && selectionCell) {
              col = selectionCell.col
              doNotScrollY = true
            }

            if (
              (rightClickOnSelectedGutter ||
                clickOnSelectedStickyRightColumn) &&
              selectionCell
            ) {
              row = selectionCell.row
              doNotScrollX = true
            }

            setSelectionCell({ col, row, doNotScrollX, doNotScrollY })
          } else {
            setSelectionCell(null)
          }

          if (clickInside) {
            event.preventDefault()
          }
        }
      },
      [
        contextMenu,
        contextMenuItems.length,
        getCursorIndex,
        editing,
        activeCell,
        columns,
        isCellDisabled,
        selection,
        hasStickyRightColumn,
        disableContextMenu,
        setSelectionMode,
        setActiveCell,
        setSelectionCell,
        selectionCell,
        data.length,
      ]
    )
    useDocumentEventListener('mousedown', onMouseDown)

    const onMouseUp = useCallback(() => {
      const scrollbarEditor = scrollbarEditorRef.current
      scrollbarEditorRef.current = null
      if (
        editing &&
        scrollbarEditor?.isConnected &&
        innerRef.current?.contains(scrollbarEditor)
      ) {
        // Let the native scrollbar drag finish, then restore keyboard editing
        // without scrolling back to the pinned, potentially offscreen editor.
        scrollbarEditor.focus({ preventScroll: true })
      }
      if (expandingSelectionFromRowIndex !== null) {
        if (expandSelectionRowsCount > 0 && activeCell) {
          let copyData: Array<Array<string>> = []

          const min: Cell = selection?.min || activeCell
          const max: Cell = selection?.max || activeCell

          for (let row = min.row; row <= max.row; ++row) {
            copyData.push([])

            for (let col = min.col; col <= max.col; ++col) {
              const { copyValue = () => null } = columns[col + 1]
              copyData[row - min.row].push(
                String(copyValue({ rowData: data[row], rowIndex: row }) ?? '')
              )
            }
          }

          Promise.all(
            copyData[0].map((_, columnIndex) => {
              const prePasteValues =
                columns[min.col + columnIndex + 1]?.prePasteValues

              const values = copyData.map((row) => row[columnIndex])
              return prePasteValues?.(values) ?? values
            })
          ).then((results) => {
            copyData = copyData.map((_, rowIndex) =>
              results.map((column) => column[rowIndex])
            )

            const newData = [...data]

            for (
              let columnIndex = 0;
              columnIndex < copyData[0].length;
              columnIndex++
            ) {
              const pasteValue =
                columns[min.col + columnIndex + 1]?.pasteValue

              if (pasteValue) {
                for (
                  let rowIndex = max.row + 1;
                  rowIndex <= max.row + expandSelectionRowsCount;
                  rowIndex++
                ) {
                  if (
                    !isCellDisabled({
                      col: columnIndex + min.col,
                      row: rowIndex,
                    })
                  ) {
                    newData[rowIndex] = pasteValue({
                      rowData: newData[rowIndex],
                      value:
                        copyData[(rowIndex - max.row - 1) % copyData.length][
                          columnIndex
                        ],
                      rowIndex,
                    })
                  }
                }
              }
            }

            onChange(newData, [
              {
                type: 'UPDATE',
                fromRowIndex: max.row + 1,
                toRowIndex: max.row + 1 + expandSelectionRowsCount,
              },
            ])
          })

          setExpandSelectionRowsCount(0)
          setActiveCell({
            col: Math.min(
              activeCell?.col ?? Infinity,
              selection?.min.col ?? Infinity
            ),
            row: Math.min(
              activeCell?.row ?? Infinity,
              selection?.min.row ?? Infinity
            ),
            doNotScrollX: true,
            doNotScrollY: true,
          })
          setSelectionCell({
            col: Math.max(activeCell?.col ?? 0, selection?.max.col ?? 0),
            row:
              Math.max(activeCell?.row ?? 0, selection?.max.row ?? 0) +
              expandSelectionRowsCount,
          })
        }
        setExpandingSelectionFromRowIndex(null)
      }

      setSelectionMode({
        columns: false,
        rows: false,
        active: false,
      })
    }, [
      editing,
      expandingSelectionFromRowIndex,
      setSelectionMode,
      expandSelectionRowsCount,
      activeCell,
      selection?.min,
      selection?.max,
      data,
      onChange,
      setActiveCell,
      setSelectionCell,
      columns,
      isCellDisabled,
    ])
    useDocumentEventListener('mouseup', onMouseUp)

    const onMouseMove = useCallback(
      (event: MouseEvent) => {
        if (expandingSelectionFromRowIndex !== null) {
          const cursorIndex = getCursorIndex(event)

          if (cursorIndex) {
            setExpandSelectionRowsCount(
              Math.max(0, cursorIndex.row - expandingSelectionFromRowIndex)
            )

            scrollTo({
              col: cursorIndex.col,
              row: Math.max(cursorIndex.row, expandingSelectionFromRowIndex),
            })
          }
        }

        if (selectionMode.active) {
          const cursorIndex = getCursorIndex(event)

          const lastColumnIndex =
            columns.length - (hasStickyRightColumn ? 3 : 2)

          setSelectionCell(
            cursorIndex && {
              col: selectionMode.columns
                ? Math.max(0, Math.min(lastColumnIndex, cursorIndex.col))
                : lastColumnIndex,
              row: selectionMode.rows
                ? Math.max(0, cursorIndex.row)
                : data.length - 1,
              doNotScrollX: !selectionMode.columns,
              doNotScrollY: !selectionMode.rows,
            }
          )
          // Small pointer movements during the opening click are not a range selection.
          if (
            !cursorIndex ||
            !activeCell ||
            cursorIndex.col !== activeCell.col ||
            cursorIndex.row !== activeCell.row
          ) {
            setEditing(false)
          }
        }
      },
      [
        scrollTo,
        activeCell,
        selectionMode.active,
        selectionMode.columns,
        selectionMode.rows,
        getCursorIndex,
        columns.length,
        hasStickyRightColumn,
        setSelectionCell,
        data.length,
        expandingSelectionFromRowIndex,
      ]
    )
    useDocumentEventListener('mousemove', onMouseMove)

    const onKeyDown = useCallback(
      (event: KeyboardEvent) => {
        if (!activeCell) {
          return
        }

        if (event.isComposing) {
          return
        }

        // Tab from last cell of a row
        if (
          event.key === 'Tab' &&
          !event.shiftKey &&
          activeCell.col ===
            columns.length - (hasStickyRightColumn ? 3 : 2) &&
          !columns[activeCell.col + 1].disableKeys
        ) {
          // Last row
          if (activeCell.row === data.length - 1) {
            if (afterTabIndexRef.current) {
              event.preventDefault()

              setActiveCell(null)
              setSelectionCell(null)
              setEditing(false)

              const allElements = getAllTabbableElements()
              const index = allElements.indexOf(afterTabIndexRef.current)

              allElements[(index + 1) % allElements.length].focus()

              return
            }
          } else {
            setActiveCell((cell) => ({ col: 0, row: (cell?.row ?? 0) + 1 }))
            setSelectionCell(null)
            setEditing(false)
            event.preventDefault()

            return
          }
        }

        // Shift+Tab from first cell of a row
        if (
          event.key === 'Tab' &&
          event.shiftKey &&
          activeCell.col === 0 &&
          !columns[activeCell.col + 1].disableKeys
        ) {
          // First row
          if (activeCell.row === 0) {
            if (beforeTabIndexRef.current) {
              event.preventDefault()

              setActiveCell(null)
              setSelectionCell(null)
              setEditing(false)

              const allElements = getAllTabbableElements()
              const index = allElements.indexOf(beforeTabIndexRef.current)

              allElements[
                (index - 1 + allElements.length) % allElements.length
              ].focus()

              return
            }
          } else {
            setActiveCell((cell) => ({
              col: columns.length - (hasStickyRightColumn ? 3 : 2),
              row: (cell?.row ?? 1) - 1,
            }))
            setSelectionCell(null)
            setEditing(false)
            event.preventDefault()

            return
          }
        }

        if (event.key?.startsWith('Arrow') || event.key === 'Tab') {
          if (editing && columns[activeCell.col + 1].disableKeys) {
            return
          }

          if (editing && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
            return
          }

          const add = (
            [x, y]: [number, number],
            cell: Cell | null
          ): Cell | null =>
            cell && {
              col: Math.max(
                0,
                Math.min(
                  columns.length - (hasStickyRightColumn ? 3 : 2),
                  cell.col + x
                )
              ),
              row: Math.max(0, Math.min(data.length - 1, cell.row + y)),
            }

          if (event.key === 'Tab' && event.shiftKey) {
            setActiveCell((cell) => add([-1, 0], cell))
            setSelectionCell(null)
          } else {
            const direction = {
              ArrowDown: [0, 1],
              ArrowUp: [0, -1],
              ArrowLeft: [-1, 0],
              ArrowRight: [1, 0],
              Tab: [1, 0],
            }[event.key] as [number, number]

            if (event.ctrlKey || event.metaKey) {
              direction[0] *= columns.length
              direction[1] *= data.length
            }

            if (event.shiftKey) {
              setSelectionCell((cell) => add(direction, cell || activeCell))
            } else {
              setActiveCell((cell) => add(direction, cell))
              setSelectionCell(null)
            }
          }
          setEditing(false)

          event.preventDefault()
        } else if (event.key === 'Escape') {
          if (!editing && !selectionCell) {
            setActiveCell(null)
          }

          setSelectionCell(null)
          setEditing(false)
        } else if (
          (event.key === 'Enter' || event.key === 'F2') &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          !event.shiftKey
        ) {
          setSelectionCell(null)

          if (editing) {
            if (!columns[activeCell.col + 1].disableKeys) {
              stopEditing()
              event.preventDefault()
            }
          } else if (!isCellDisabled(activeCell)) {
            lastEditingCellRef.current = activeCell
            setEditing(true)
            scrollTo(activeCell)
            event.preventDefault()
          }
        } else if (
          event.key === 'Enter' &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey &&
          event.shiftKey
        ) {
          insertRowAfter(selection?.max.row || activeCell.row)
        } else if (
          event.key === 'd' &&
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          !event.shiftKey
        ) {
          duplicateRows(
            selection?.min.row || activeCell.row,
            selection?.max.row
          )
          event.preventDefault()
        } else if (
          (isPrintableUnicode(event.key) || event.code.match(/Key[A-Z]$/)) &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey
        ) {
          if (!editing && !isCellDisabled(activeCell)) {
            lastEditingCellRef.current = activeCell
            setSelectionCell(null)
            setEditing(true)
            scrollTo(activeCell)
          }
        } else if (['Backspace', 'Delete'].includes(event.key)) {
          if (!editing) {
            deleteSelection()
            event.preventDefault()
          }
        } else if (event.key === 'a' && (event.ctrlKey || event.metaKey)) {
          if (!editing) {
            setActiveCell({
              col: 0,
              row: 0,
              doNotScrollY: true,
              doNotScrollX: true,
            })
            setSelectionCell({
              col: columns.length - (hasStickyRightColumn ? 3 : 2),
              row: data.length - 1,
              doNotScrollY: true,
              doNotScrollX: true,
            })
            event.preventDefault()
          }
        }
      },
      [
        activeCell,
        columns,
        data.length,
        deleteSelection,
        duplicateRows,
        editing,
        insertRowAfter,
        isCellDisabled,
        scrollTo,
        selection?.max.row,
        selection?.min.row,
        selectionCell,
        setActiveCell,
        setSelectionCell,
        stopEditing,
        hasStickyRightColumn,
      ]
    )
    useDocumentEventListener('keydown', onKeyDown)

    const onContextMenu = useCallback(
      (event: MouseEvent) => {
        const clickInside =
          innerRef.current?.contains(event.target as Node) || false

        const cursorIndex = clickInside
          ? getCursorIndex(event, true, true)
          : null

        const clickOnActiveCell =
          cursorIndex &&
          activeCell &&
          activeCell.col === cursorIndex.col &&
          activeCell.row === cursorIndex.row &&
          editing

        if (clickInside && !clickOnActiveCell) {
          event.preventDefault()
        }
      },
      [getCursorIndex, activeCell, editing]
    )
    useDocumentEventListener('contextmenu', onContextMenu)

    useEffect(() => {
      const items: ContextMenuItem[] = []

      if (activeCell?.row !== undefined) {
        items.push(
          {
            type: 'COPY',
            action: (): void => {
              onCopy()
              setContextMenu(null)
            },
          },
          {
            type: 'COPY_WITH_HEADERS',
            action: (): void => {
              onCopyWithHeaders()
              setContextMenu(null)
            },
          },
          {
            type: 'CUT',
            action: (): void => {
              onCut()
              setContextMenu(null)
            },
          },
          {
            type: 'PASTE',
            action: async (): Promise<void> => {
              setContextMenu(null)
              const clipboard = navigator.clipboard
              let pasteData: string[][][] | undefined

              try {
                if (clipboard?.read) {
                  const items = await clipboard.read()
                  pasteData = await Promise.all(
                    items.map(async (item) => {
                      if (item.types.includes('text/html')) {
                        const html = await item.getType('text/html')
                        return parseTextHtmlData(await html.text())
                      }
                      if (item.types.includes('text/plain')) {
                        const text = await item.getType('text/plain')
                        return parseTextPlainData(await text.text())
                      }
                      if (item.types.includes('text')) {
                        const html = await item.getType('text')
                        return parseTextHtmlData(await html.text())
                      }
                      return [['']]
                    })
                  )
                } else if (clipboard?.readText) {
                  pasteData = [parseTextPlainData(await clipboard.readText())]
                }
              } catch {
                // Browsers can deny programmatic reads even when the API is available.
              }

              if (!pasteData) {
                alert(
                  'Could not read the clipboard. Press Ctrl+V or Cmd+V to paste.'
                )
                return
              }

              pasteData.forEach(applyPasteDataToDatasheet)
            },
          }
        )
      }

      if (selection?.max.row !== undefined) {
        items.push({
          type: 'INSERT_ROW_BELLOW',
          action: () => {
            setContextMenu(null)
            insertRowAfter(selection.max.row)
          },
        })
      } else if (activeCell?.row !== undefined) {
        items.push({
          type: 'INSERT_ROW_BELLOW',
          action: () => {
            setContextMenu(null)
            insertRowAfter(activeCell.row)
          },
        })
      }

      if (
        selection?.min.row !== undefined &&
        selection.min.row !== selection.max.row
      ) {
        items.push({
          type: 'DUPLICATE_ROWS',
          fromRow: selection.min.row + 1,
          toRow: selection.max.row + 1,
          action: () => {
            setContextMenu(null)
            duplicateRows(selection.min.row, selection.max.row)
          },
        })
      } else if (activeCell?.row !== undefined) {
        items.push({
          type: 'DUPLICATE_ROW',
          action: () => {
            setContextMenu(null)
            duplicateRows(activeCell.row)
          },
        })
      }

      if (
        selection?.min.row !== undefined &&
        selection.min.row !== selection.max.row
      ) {
        items.push({
          type: 'DELETE_ROWS',
          fromRow: selection.min.row + 1,
          toRow: selection.max.row + 1,
          action: () => {
            setContextMenu(null)
            deleteRows(selection.min.row, selection.max.row)
          },
        })
      } else if (activeCell?.row !== undefined) {
        items.push({
          type: 'DELETE_ROW',
          action: () => {
            setContextMenu(null)
            deleteRows(activeCell.row)
          },
        })
      }

      setContextMenuItems(items)
      if (!items.length) {
        setContextMenu(null)
      }
    }, [
      selection,
      activeCell,
      deleteRows,
      duplicateRows,
      insertRowAfter,
      onCut,
      onCopy,
      onCopyWithHeaders,
      applyPasteDataToDatasheet,
    ])

    const contextMenuItemsRef = useRef(contextMenuItems)
    contextMenuItemsRef.current = contextMenuItems

    const getContextMenuItems = useCallback(
      () => contextMenuItemsRef.current,
      []
    )

    useImperativeHandle(ref, () => ({
      activeCell: getCellWithId(activeCell, columns),
      selection: getSelectionWithId(
        selection ??
          (activeCell ? { min: activeCell, max: activeCell } : null),
        columns
      ),
      setSelection: (value) => {
        const selection = getSelection(
          value,
          columns.length - (hasStickyRightColumn ? 2 : 1),
          data.length,
          columns
        )

        setActiveCell(selection?.min || null)
        setEditing(false)
        setSelectionMode({ columns: false, active: false, rows: false })
        setSelectionCell(selection?.max || null)
      },
      setActiveCell: (value) => {
        const cell = getCell(
          value,
          columns.length - (hasStickyRightColumn ? 2 : 1),
          data.length,
          columns
        )

        setActiveCell(cell)
        setEditing(false)
        setSelectionMode({ columns: false, active: false, rows: false })
        setSelectionCell(null)
      },
    }))

    const callbacksRef = useRef({
      onFocus,
      onBlur,
      onActiveCellChange,
      onSelectionChange,
    })
    callbacksRef.current.onFocus = onFocus
    callbacksRef.current.onBlur = onBlur
    callbacksRef.current.onActiveCellChange = onActiveCellChange
    callbacksRef.current.onSelectionChange = onSelectionChange

    useEffect(() => {
      if (lastEditingCellRef.current) {
        if (editing) {
          callbacksRef.current.onFocus({
            cell: getCellWithId(lastEditingCellRef.current, columns),
          })
        } else {
          callbacksRef.current.onBlur({
            cell: getCellWithId(lastEditingCellRef.current, columns),
          })
        }
      }
    }, [editing, columns])

    useEffect(() => {
      callbacksRef.current.onActiveCellChange({
        cell: getCellWithId(activeCell, columns),
      })
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeCell?.col, activeCell?.row, columns])

    useEffect(() => {
      callbacksRef.current.onSelectionChange({
        selection: getSelectionWithId(
          selection ??
            (activeCell ? { min: activeCell, max: activeCell } : null),
          columns
        ),
      })
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
      // eslint-disable-next-line react-hooks/exhaustive-deps
      selection?.min.col ?? activeCell?.col,
      // eslint-disable-next-line react-hooks/exhaustive-deps
      selection?.min.row ?? activeCell?.row,
      // eslint-disable-next-line react-hooks/exhaustive-deps
      selection?.max.col ?? activeCell?.col,
      // eslint-disable-next-line react-hooks/exhaustive-deps
      selection?.max.row ?? activeCell?.row,
      activeCell?.col,
      activeCell?.row,
      columns,
    ])

    return (
      <div className={className} style={style}>
        <div
          ref={beforeTabIndexRef}
          tabIndex={rawColumns.length && data.length ? 0 : undefined}
          onFocus={(e) => {
            e.target.blur()
            setActiveCell({ col: 0, row: 0 })
          }}
        />
        <Grid
          columns={columns}
          outerRef={outerRef}
          columnWidths={columnWidths}
          hasStickyRightColumn={hasStickyRightColumn}
          displayHeight={displayHeight}
          data={data}
          fullWidth={fullWidth}
          headerRowHeight={headerRowHeight}
          activeCell={activeCell}
          innerRef={innerRef}
          rowHeight={getRowSize}
          rowKey={rowKey}
          selection={selection}
          rowClassName={rowClassName}
          editing={editing}
          getContextMenuItems={getContextMenuItems}
          setRowData={setRowData}
          deleteRows={deleteRows}
          insertRowAfter={insertRowAfter}
          duplicateRows={duplicateRows}
          stopEditing={stopEditing}
          cellClassName={cellClassName}
          onScroll={handleScroll}
          stickyFirstColumn={stickyFirstColumn}
        >
          <SelectionRect
            columnRights={columnRights}
            columnWidths={columnWidths}
            activeCell={activeCell}
            selection={selection}
            headerRowHeight={headerRowHeight}
            rowHeight={getRowSize}
            hasStickyRightColumn={hasStickyRightColumn}
            dataLength={data.length}
            viewHeight={height}
            viewWidth={width}
            contentWidth={fullWidth ? undefined : contentWidth}
            edges={edges}
            editing={editing}
            isCellDisabled={isCellDisabled}
            expandSelection={expandSelection}
            stickyFirstColumn={stickyFirstColumn}
            scrollLeft={scrollLeft}
          />
        </Grid>
        <div
          ref={afterTabIndexRef}
          tabIndex={rawColumns.length && data.length ? 0 : undefined}
          onFocus={(e) => {
            e.target.blur()
            setActiveCell({
              col: columns.length - (hasStickyRightColumn ? 3 : 2),
              row: data.length - 1,
            })
          }}
        />
        {!lockRows && addRowsButtonVisible && AddRowsComponent && (
          <AddRowsComponent
            addRows={(count) => insertRowAfter(data.length - 1, count)}
            onAddClick={onAddRows}
            translationKeys={addRowsButtonText ? { button: addRowsButtonText } : undefined}
            showRowCountInput={showRowCountInput}
          />
        )}
        {contextMenu && contextMenuItems.length > 0 && (
          <ContextMenuComponent
            clientX={contextMenu.x}
            clientY={contextMenu.y}
            cursorIndex={contextMenu.cursorIndex}
            items={contextMenuItems}
            close={() => setContextMenu(null)}
          />
        )}
      </div>
          )
    }
  )
) as <T extends any>(
  props: DataSheetGridProps<T> & { ref?: React.ForwardedRef<DataSheetGridRef> }
) => React.ReactElement

// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
DataSheetGrid.displayName = 'DataSheetGrid'
