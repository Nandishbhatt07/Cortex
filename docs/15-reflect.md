# Reflect across your memories

Open **Ask Cortex**, choose **Reflect**, and select **All workspaces I own** to combine your own libraries. The default is the current workspace. In the broader mode, workspaces shared with you by someone else are excluded. Your own workspaces can contain contributions by other people. Follow the source buttons to read the exact revisions. Review the other passages the model saw when an interpretation seems surprising.

Try recording a constraint in one workspace and a result in another. Ask which plan fits both. Change the constraint, ask again and check whether the answer follows the change. An edit date records when you changed a note, not when an event took place.

## Local setup

The Windows x64 setup script `install_reflection.ps1` downloads a pinned [llama.cpp Vulkan build](https://github.com/ggml-org/llama.cpp/releases/tag/b13335) and [Qwen3 4B Instruct 2507 Q4_K_M](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/tree/a06e946bb6b655725eafa393f4a9745d460374c9) and checks SHA-256 digests. Allow about 3 GB. The files live in the ignored `.local/reason` directory. The app uses NVIDIA Vulkan when detected. The CPU path can be slow and requires enough available RAM. This optional install is separate from the Docker image. With the app running, use `.\.venv\Scripts\python.exe check_reflection.py` for a live check with a temporary account. Its two notes are deleted afterwards. The account expires under the usual sample retention rules.

## What the model sees

Cortex ranks indexed passages across the authorized scope and combines the results of up to three portions of a longer question. Recent material fills spare slots. It sends up to twelve distinct items, one excerpt each, with a shared title and text budget of 7,900 characters. It searches the index for every question. Reflect receives no chat history and has no tools or internet connection. For saved threads, open [Conversations](windows-release.md#conversations-and-recovery). Missing or old details, approximate retrieval, untrusted document instructions and model errors can all affect a recommendation. After validating the model’s citation IDs, Cortex also links passages containing an exact date, time or supported measurement mentioned in the answer when the detail appears in only one input. This helps locate an omitted source. Coincidental matches are possible. A matching number cannot prove a conclusion. Check the quote and surrounding text. Use **Ask** for a direct quotation or **Gather notes** for passages without generated advice.

Each request starts a local process and sends the prompt through standard input. One inference runs at a time. The first call also checks the model digest. Cortex rechecks access and current revisions for every input before returning prose. It rejects unknown source numbers and suppresses uncited answers. Source references verify the excerpts, not the truth of a generated conclusion. Cross-workspace responses cannot be saved directly into a potentially shared workspace.

## Engineering review

Predict which source will disappear when you change from all owned workspaces to one. Reproduce the change with two personal notes. Add a regression test for an unrelated recent note competing with a much older relevant one. Compare keyword, hybrid and model results before drawing conclusions about quality.

**Interview question** — Why does Cortex recheck every input after generation, even when the model cites just one? What would you change if a library grew to a million documents?
