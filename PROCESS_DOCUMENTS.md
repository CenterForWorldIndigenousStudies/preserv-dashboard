# Process Documents

Keywords: Process page, Google Drive file selection, recursive folder, batch draft, source files, Process batch, help

Use the Process page to assemble a batch from Google Drive sources, save it as a draft, and submit it to the preservation pipeline.

## Choose sources

Expand **Browse Google Drive files and folders** to explore the available source roots. **Browse** opens a folder without selecting it. Expand nested folders and use **Load more** when a folder has additional pages.

- Select a folder to include its files recursively, including files in all descendant folders.
- Select a file to include only that file. Sibling files stay out of the batch unless you select them or their containing folder.
- You may select folders and files together. If a selected file also falls within a selected folder, it is processed once.

A file covered by a selected folder shows **Included by selected folder**. Deselect the folder if you need to narrow that scope. The **Selected Sources** panel lists your explicit selections and their Drive IDs. Use **Remove** there to clear a selection without reopening the tree.

## Create and submit a draft

Enter a unique batch name and choose the stages to run. If needed, choose an existing collection or propose a new one through the collection dialog. Select at least one source file or folder, then create the batch draft.
Creating the draft records source IDs; it does not ingest files yet.

Open a draft from the batch cart to review its sources, stages, and documents. You can add or remove sources. Save the draft with **Save draft**. A draft with only one selected file is valid.
If you add a Drive source to a document-only draft, Data Ingester runs first and then the selected downstream stages. The draft shows this change before you save.

When the draft is ready, select **Process batch**. Recent launch activity confirms early acceptance; use [Batches](/batches) for monitoring and investigation. A submitted batch can still fail during processing, so check its status there.
