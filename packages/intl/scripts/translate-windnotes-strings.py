# -*- coding: utf-8 -*-
"""Fills zh-Hant / zh-Hans / ja translations for Windnotes-specific strings
(AI assistant and encrypted remote sync) that lingui extract left empty."""
import re
import sys
from pathlib import Path

DASH = "\u2014"
ELL = "\u2026"

T = {
    "AI": ("AI", "AI", "AI"),
    "AI access to notes": ("AI 讀取筆記的範圍", "AI 读取笔记的范围", "AIがノートを読む範囲"),
    "AI chat history cleared": ("已清除 AI 對話紀錄", "已清除 AI 对话记录", "AIのチャット履歴を消去しました"),
    f"AI interpretation {DASH} open the cited notes before relying on it.": (
        f"AI 解讀 {DASH} 採信前請先開啟引用的筆記。",
        f"AI 解读 {DASH} 采信前请先打开引用的笔记。",
        "AIによる解釈です。信用する前に引用されたノートを確認してください。",
    ),
    "AI is not set up yet.": ("尚未設定 AI。", "尚未设置 AI。", "AIはまだ設定されていません。"),
    "AI is not set up. Open AI settings to add a provider.": (
        "尚未設定 AI。請開啟 AI 設定新增供應商。",
        "尚未设置 AI。请打开 AI 设置添加提供方。",
        "AIが設定されていません。AI設定を開いてプロバイダーを追加してください。",
    ),
    "AI search index cleared": ("已清除 AI 搜尋索引", "已清除 AI 搜索索引", "AI検索インデックスを消去しました"),
    "AI settings saved": ("已儲存 AI 設定", "已保存 AI 设置", "AI設定を保存しました"),
    "An API key is stored in the device keychain": (
        "裝置金鑰圈已儲存 API 金鑰",
        "设备钥匙串已保存 API 密钥",
        "APIキーが端末のキーチェーンに保存されています",
    ),
    "Based on {count} note(s) found by {method}.": (
        "依據以{method}找到的 {count} 篇筆記。",
        "依据以{method}找到的 {count} 篇笔记。",
        "{method}で見つかった{count}件のノートに基づきます。",
    ),
    "Chat history is stored only on this device. Notes created from AI answers are kept.": (
        "對話紀錄只儲存在此裝置。從 AI 回答建立的筆記會保留。",
        "对话记录只保存在此设备。从 AI 回答创建的笔记会保留。",
        "チャット履歴はこの端末にのみ保存されます。AIの回答から作成したノートは保持されます。",
    ),
    "Remove AI configuration": ("移除 AI 設定", "移除 AI 设置", "AI設定を削除"),
    "AI configuration removed": ("已移除 AI 設定", "已移除 AI 设置", "AI設定を削除しました"),
    "Deletes the provider settings, the stored API key, the search index and chat history from this device. Your notes are not changed.": (
        "從此裝置刪除供應商設定、已儲存的 API 金鑰、搜尋索引與對話紀錄。你的筆記不會被更改。",
        "从此设备删除提供方设置、已保存的 API 密钥、搜索索引与对话记录。你的笔记不会被更改。",
        "この端末からプロバイダー設定、保存済みAPIキー、検索インデックス、チャット履歴を削除します。ノートは変更されません。",
    ),
    "Clear AI chat history": ("清除 AI 對話紀錄", "清除 AI 对话记录", "AIのチャット履歴を消去"),
    "Clear index": ("清除索引", "清除索引", "インデックスを消去"),
    "Connect an OpenAI-compatible AI provider to summarize, reflect on, and ask about your notes. Notes stay on this device unless you send them to the provider you choose.": (
        "連接相容 OpenAI 的 AI 供應商，以摘要、反思及詢問你的筆記。除非你選擇傳送，筆記會保留在此裝置。",
        "连接兼容 OpenAI 的 AI 提供方，以摘要、反思和询问你的笔记。除非你选择发送，笔记会保留在此设备。",
        "OpenAI互換のAIプロバイダーを接続して、ノートの要約・振り返り・質問ができます。送信を選ばない限りノートはこの端末に留まります。",
    ),
    "Don't ask again for this provider and scope": (
        "此供應商與範圍不再詢問",
        "此提供方与范围不再询问",
        "このプロバイダーと範囲は今後確認しない",
    ),
    "Embedding model (optional)": ("嵌入模型（選填）", "嵌入模型（可选）", "埋め込みモデル（任意）"),
    "Exclude from AI": ("排除於 AI 之外", "排除于 AI 之外", "AIから除外"),
    "Include in AI again": ("重新允許 AI 使用", "重新允许 AI 使用", "AIで再び使用する"),
    "keyword search": ("關鍵字搜尋", "关键字搜索", "キーワード検索"),
    "Load models": ("載入模型", "加载模型", "モデルを読み込む"),
    "Local endpoint (Ollama, LM Studio)": (
        "本機端點（Ollama、LM Studio）",
        "本机端点（Ollama、LM Studio）",
        "ローカルエンドポイント（Ollama、LM Studio）",
    ),
    "No embedding model is configured.": ("未設定嵌入模型。", "未设置嵌入模型。", "埋め込みモデルが設定されていません。"),
    "No search index yet.": ("尚無搜尋索引。", "尚无搜索索引。", "検索インデックスはまだありません。"),
    "Notes you excluded from AI will become available to AI again.": (
        "你排除於 AI 之外的筆記將再次提供給 AI。",
        "你排除于 AI 之外的笔记将再次提供给 AI。",
        "AIから除外したノートが再びAIで利用できるようになります。",
    ),
    "Open AI settings": ("開啟 AI 設定", "打开 AI 设置", "AI設定を開く"),
    "OpenAI-compatible (HTTPS)": ("OpenAI 相容（HTTPS）", "OpenAI 兼容（HTTPS）", "OpenAI互換（HTTPS）"),
    "Plain HTTP is only allowed for localhost endpoints. Use HTTPS or a localhost address.": (
        "僅允許 localhost 端點使用明文 HTTP。請使用 HTTPS 或 localhost 位址。",
        "仅允许 localhost 端点使用明文 HTTP。请使用 HTTPS 或 localhost 地址。",
        "平文HTTPはlocalhostエンドポイントのみ許可されます。HTTPSかlocalhostアドレスを使用してください。",
    ),
    "Processed by your configured local AI provider.": (
        "由你設定的本機 AI 供應商處理。",
        "由你设置的本机 AI 提供方处理。",
        "設定したローカルAIプロバイダーで処理されます。",
    ),
    "Check storage location": ("檢查儲存空間位置", "检查存储空间位置", "ストレージの場所を確認"),
    f"Checking storage{ELL}": ("正在檢查儲存空間…", "正在检查存储空间…", "ストレージを確認中…"),
    "An encrypted vault already exists at this location. This device will join it.": (
        "此位置已有加密保管庫。此裝置將加入該保管庫。",
        "此位置已有加密保管库。此设备将加入该保管库。",
        "この場所には既に暗号化された保管庫があります。この端末はそれに参加します。",
    ),
    "No vault exists at this location yet. A new encrypted vault will be created here.": (
        "此位置尚無保管庫。將在此建立新的加密保管庫。",
        "此位置尚无保管库。将在此创建新的加密保管库。",
        "この場所にはまだ保管庫がありません。新しい暗号化保管庫をここに作成します。",
    ),
    "Choose a separate vault passphrase with at least 12 characters. It will not be uploaded.": (
        "請設定至少 12 個字元的獨立保管庫密碼。它不會被上傳。",
        "请设置至少 12 个字符的独立保管库密码。它不会被上传。",
        "12文字以上の別の保管庫パスフレーズを設定してください。アップロードはされません。",
    ),
    "HTTPS WebDAV directory URL": ("HTTPS WebDAV 目錄 URL", "HTTPS WebDAV 目录 URL", "HTTPS WebDAV ディレクトリURL"),
    "{protocol} host or directory URL": ("{protocol} 主機或目錄 URL", "{protocol} 主机或目录 URL", "{protocol} ホストまたはディレクトリURL"),
    "This code is for a different vault.": ("此代碼屬於另一個保管庫。", "此代码属于另一个保管库。", "このコードは別の保管庫のものです。"),
    "Check GitHub for a new Windnotes release.": ("到 GitHub 檢查是否有新的 Windnotes 版本。", "到 GitHub 检查是否有新的 Windnotes 版本。", "GitHubで新しいWindnotesのリリースを確認します。"),
    "Open source libraries used in Windnotes": ("Windnotes 使用的開放原始碼程式庫", "Windnotes 使用的开源代码库", "Windnotesで使用しているオープンソースライブラリ"),
    "Use a Notesnook account": ("使用 Notesnook 帳號", "使用 Notesnook 账号", "Notesnookアカウントを使用"),
    "Ask about this note": ("詢問這篇筆記", "询问这篇笔记", "このノートについて質問"),
    "API key": ("API 金鑰", "API 密钥", "APIキー"),
    "Endpoint address": ("端點位址", "端点地址", "エンドポイントアドレス"),
    "Chat model": ("對話模型", "对话模型", "チャットモデル"),
    "The API key cannot be stored securely on this device, so it was not saved.": ("此裝置無法安全儲存 API 金鑰，因此未儲存。", "此设备无法安全保存 API 密钥，因此未保存。", "この端末ではAPIキーを安全に保存できないため、保存しませんでした。"),
    "Reflect on this": ("反思這篇筆記", "反思这篇笔记", "このノートを振り返る"),
    "Remove stored API key": ("移除已儲存的 API 金鑰", "移除已保存的 API 密钥", "保存済みのAPIキーを削除"),
    "Required to search across all your notes. Note excerpts are sent to this provider when the search index is built.": (
        "搜尋所有筆記時需要。建立搜尋索引時，筆記片段會傳送至此供應商。",
        "搜索所有笔记时需要。建立搜索索引时，笔记片段会发送至此提供方。",
        "すべてのノートを検索するために必要です。検索インデックスの構築時にノートの一部がこのプロバイダーへ送信されます。",
    ),
    "Search index": ("搜尋索引", "搜索索引", "検索インデックス"),
    "semantic search": ("語意搜尋", "语义搜索", "セマンティック検索"),
    "Send note text to the AI provider?": (
        "將筆記文字傳送給 AI 供應商？",
        "将笔记文字发送给 AI 提供方？",
        "ノートのテキストをAIプロバイダーに送信しますか？",
    ),
    "Set an embedding model to build the search index.": (
        "設定嵌入模型以建立搜尋索引。",
        "设置嵌入模型以建立搜索索引。",
        "埋め込みモデルを設定して検索インデックスを構築してください。",
    ),
    "Summarize": ("摘要", "摘要", "要約する"),
    "Text from the notes in this conversation is sent to your AI provider.": (
        "此對話中筆記的文字會傳送給你的 AI 供應商。",
        "此对话中笔记的文字会发送给你的 AI 提供方。",
        "この会話のノートのテキストは、設定したAIプロバイダーに送信されます。",
    ),
    "The AI configuration is incomplete or invalid.": ("AI 設定不完整或無效。", "AI 设置不完整或无效。", "AIの設定が不完全か無効です。"),
    "The AI endpoint could not be reached.": ("無法連線至 AI 端點。", "无法连接至 AI 端点。", "AIエンドポイントに接続できません。"),
    "The AI endpoint did not respond in time.": ("AI 端點未在時間內回應。", "AI 端点未在时间内回应。", "AIエンドポイントが時間内に応答しませんでした。"),
    "The AI endpoint is unavailable.": ("AI 端點無法使用。", "AI 端点无法使用。", "AIエンドポイントを利用できません。"),
    "The AI model is not available.": ("AI 模型無法使用。", "AI 模型无法使用。", "AIモデルを利用できません。"),
    "The AI model returned an empty response.": ("AI 模型傳回空白回應。", "AI 模型返回空回应。", "AIモデルが空の応答を返しました。"),
    "The AI provider does not support this.": ("AI 供應商不支援此功能。", "AI 提供方不支持此功能。", "AIプロバイダーはこの機能に対応していません。"),
    "The AI provider is rate limiting requests. Try again later.": (
        "AI 供應商正在限制請求頻率。請稍後再試。",
        "AI 提供方正在限制请求频率。请稍后再试。",
        "AIプロバイダーのレート制限中です。後でもう一度お試しください。",
    ),
    "The AI provider rejected the credentials.": ("AI 供應商拒絕了憑證。", "AI 提供方拒绝了凭据。", "AIプロバイダーが認証情報を拒否しました。"),
    "The AI provider returned an unexpected response.": (
        "AI 供應商傳回非預期的回應。",
        "AI 提供方返回意外的回应。",
        "AIプロバイダーが予期しない応答を返しました。",
    ),
    "The AI request failed.": ("AI 請求失敗。", "AI 请求失败。", "AIリクエストに失敗しました。"),
    "The AI request was cancelled.": ("AI 請求已取消。", "AI 请求已取消。", "AIリクエストをキャンセルしました。"),
    "The AI search index is damaged. Rebuild it in AI settings.": (
        "AI 搜尋索引已損壞。請在 AI 設定中重建。",
        "AI 搜索索引已损坏。请在 AI 设置中重建。",
        "AI検索インデックスが破損しています。AI設定で再構築してください。",
    ),
    "The answer was cut short by the model's length limit.": (
        "回答因模型長度限制而被截斷。",
        "回答因模型长度限制而被截断。",
        "モデルの長さ制限により回答が途中で切れました。",
    ),
    "The search index is derived data. Your notes are not changed.": (
        "搜尋索引是衍生資料。你的筆記不會被更改。",
        "搜索索引是衍生数据。你的笔记不会被更改。",
        "検索インデックスは派生データです。ノートは変更されません。",
    ),
    "The selected notes are too long for this model.": (
        "所選筆記對此模型而言太長。",
        "所选笔记对此模型而言太长。",
        "選択したノートがこのモデルには長すぎます。",
    ),
    f"Thinking{ELL}": ("思考中…", "思考中…", "考えています…"),
    "This note is excluded from AI. Include it again to use AI here.": (
        "此筆記已排除於 AI 之外。重新允許後才能在這裡使用 AI。",
        "此笔记已排除于 AI 之外。重新允许后才能在这里使用 AI。",
        "このノートはAIから除外されています。再び許可するとここでAIを使えます。",
    ),
    "Unlock this note to use AI.": ("請先解鎖此筆記再使用 AI。", "请先解锁此笔记再使用 AI。", "このノートをロック解除してからAIを使用してください。"),
    "Unlock Windnotes to use AI.": ("請先解鎖 Windnotes 再使用 AI。", "请先解锁 Windnotes 再使用 AI。", "Windnotesのロックを解除してからAIを使用してください。"),
    "Update index": ("更新索引", "更新索引", "インデックスを更新"),
    f"Indexing new notes{ELL}": ("正在索引新筆記…", "正在索引新笔记…", "新しいノートをインデックス中…"),
    "Use HTTPS. Text from the notes you ask about is sent to this provider; the API key is stored only in the device keychain.": (
        "請使用 HTTPS。你詢問的筆記文字會傳送至此供應商；API 金鑰只儲存在裝置金鑰圈。",
        "请使用 HTTPS。你询问的笔记文字会发送至此提供方；API 密钥只保存在设备钥匙串。",
        "HTTPSを使用してください。質問したノートのテキストはこのプロバイダーに送信され、APIキーは端末のキーチェーンにのみ保存されます。",
    ),
    "Windnotes will send text from {notes} note(s) (about {size} KB) to {host}. Your API key and storage credentials are never included.": (
        "Windnotes 將把 {notes} 篇筆記的文字（約 {size} KB）傳送至 {host}。不會包含你的 API 金鑰與儲存認證。",
        "Windnotes 将把 {notes} 篇笔记的文字（约 {size} KB）发送至 {host}。不会包含你的 API 密钥与存储凭据。",
        "Windnotesは{notes}件のノートのテキスト（約{size} KB）を{host}に送信します。APIキーとストレージ認証情報は含まれません。",
    ),
    "{count} citation(s) from the AI could not be matched to your notes and were removed.": (
        "{count} 個 AI 引用無法對應到你的筆記，已被移除。",
        "{count} 个 AI 引用无法对应到你的笔记，已被移除。",
        "{count}件のAI引用がノートと一致しなかったため削除しました。",
    ),
    "{count} notes are excluded from AI. Excluded notes are never sent to a provider and are not indexed.": (
        "{count} 篇筆記已排除於 AI 之外。被排除的筆記不會傳送給供應商，也不會建立索引。",
        "{count} 篇笔记已排除于 AI 之外。被排除的笔记不会发送给提供方，也不会建立索引。",
        "{count}件のノートがAIから除外されています。除外されたノートはプロバイダーに送信されず、インデックス化もされません。",
    ),
    "{notes} notes, {chunks} passages indexed": (
        "已索引 {notes} 篇筆記、{chunks} 個段落",
        "已索引 {notes} 篇笔记、{chunks} 个段落",
        "{notes}件のノート、{chunks}個の断片をインデックス済み",
    ),
    "Connected. {count} models available; {model} is selected.": (
        "已連線。可用模型 {count} 個；已選擇 {model}。",
        "已连接。可用模型 {count} 个；已选择 {model}。",
        "接続しました。{count}個のモデルが利用可能、{model}が選択されています。",
    ),
    "Controls what Windnotes may read when you ask a question. Default is the note you are currently viewing.": (
        "控制提問時 Windnotes 可讀取的內容。預設為你目前檢視的筆記。",
        "控制提问时 Windnotes 可读取的内容。默认为你当前查看的笔记。",
        "質問時にWindnotesが読める範囲を制御します。既定は現在表示中のノートです。",
    ),
    "Indexed {notes} notes": ("已索引 {notes} 篇筆記", "已索引 {notes} 篇笔记", "{notes}件のノートをインデックスしました"),
    "Indexing {done}/{total}": ("正在索引 {done}/{total}", "正在索引 {done}/{total}", "インデックス中 {done}/{total}"),
    "Insert into note": ("插入筆記", "插入笔记", "ノートに挿入"),
    "Inserted into the note": ("已插入筆記", "已插入笔记", "ノートに挿入しました"),
    "Leave empty to keep the stored key. The key is never written to your notes, backups, or sync files.": (
        "留空以保留已儲存的金鑰。金鑰永遠不會寫入筆記、備份或同步檔案。",
        "留空以保留已保存的密钥。密钥永远不会写入笔记、备份或同步文件。",
        "空欄にすると保存済みのキーを保持します。キーはノート・バックアップ・同期ファイルには決して書き込まれません。",
    ),
    "Model id": ("模型 ID", "模型 ID", "モデルID"),
    "My notes": ("我的筆記", "我的笔记", "マイノート"),
    "Create note": ("建立筆記", "创建笔记", "ノートを作成"),
    "Note created": ("已建立筆記", "已创建笔记", "ノートを作成しました"),
    "Notes I select": ("我選取的筆記", "我选取的笔记", "選択したノート"),
    "related notes": ("相關筆記", "相关笔记", "関連ノート"),
    "Remove all exclusions": ("移除所有排除", "移除所有排除", "除外をすべて解除"),
    "Requests go to the address below and are processed by your own local server. Nothing is sent to Windnotes.": (
        "請求會送往下方位址，由你自己的本機伺服器處理。不會傳送任何內容給 Windnotes。",
        "请求会送往下方地址，由你自己的本机服务器处理。不会发送任何内容给 Windnotes。",
        "リクエストは下のアドレスに送られ、自分のローカルサーバーで処理されます。Windnotesには何も送信されません。",
    ),
    f"Search notes to add{ELL}": ("搜尋要加入的筆記…", "搜索要添加的笔记…", "追加するノートを検索…"),
    "This note is open in the editor, so the text was copied for you to paste.": (
        "此筆記正在編輯器中開啟，文字已複製供你貼上。",
        "此笔记正在编辑器中打开，文字已复制供你粘贴。",
        "このノートはエディターで開いているため、テキストをコピーしました。貼り付けてください。",
    ),
    "This note": ("此筆記", "此笔记", "このノート"),
    "This note only": ("僅此筆記", "仅此笔记", "このノートのみ"),
    "All my notes": ("我的所有筆記", "我的所有笔记", "すべてのノート"),
    "Ask about this note, or start with a suggestion. Answers cite the notes they rely on.": (
        "詢問這篇筆記，或從建議開始。回答會引用所依據的筆記。",
        "询问这篇笔记，或从建议开始。回答会引用所依据的笔记。",
        "このノートについて質問するか、候補から始めてください。回答は根拠となるノートを引用します。",
    ),
    f"Ask about your note{ELL}": ("詢問你的筆記…", "询问你的笔记…", "ノートについて質問…"),
    "Clear conversation": ("清除對話", "清除对话", "会話を消去"),
    f"Codes match {DASH} approve": (f"代碼相符 {DASH} 核准", f"代码相符 {DASH} 批准", f"コードが一致 {DASH} 承認"),
    "Compare this code with the one displayed on the new device. Approve only if you control that device and the codes match.": (
        "將此代碼與新裝置上顯示的代碼比較。唯有在該裝置由你控制且代碼相符時才核准。",
        "将此代码与新设备上显示的代码比较。只有在该设备由你控制且代码相符时才批准。",
        "このコードを新しい端末に表示されたコードと比較してください。その端末を管理していてコードが一致する場合のみ承認します。",
    ),
    "{count} selected notes": ("{count} 篇選取的筆記", "{count} 篇选取的笔记", "選択したノート{count}件"),
    "1 selected note": ("1 篇選取的筆記", "1 篇选取的笔记", "選択したノート1件"),
    "What is still unresolved?": ("還有什麼尚未解決？", "还有什么尚未解决？", "まだ解決していないことは？"),
    "What themes keep coming back?": ("哪些主題不斷重複出現？", "哪些主题不断重复出现？", "繰り返し現れるテーマは？"),
    "Where do I contradict myself?": ("我在哪裡自相矛盾？", "我在哪里自相矛盾？", "自分の中で矛盾しているのはどこ？"),
    # Encrypted remote sync
    "Allow plain FTP for this connection": ("允許此連線使用明文 FTP", "允许此连接使用明文 FTP", "この接続で平文FTPを許可"),
    "Approve a new device?": ("核准新裝置？", "批准新设备？", "新しい端末を承認しますか？"),
    "Back to welcome": ("返回歡迎頁", "返回欢迎页", "ウェルカムに戻る"),
    "Cancel pairing": ("取消配對", "取消配对", "ペアリングをキャンセル"),
    "Change storage connection": ("變更儲存連線", "变更存储连接", "ストレージ接続を変更"),
    "Check the SHA256 host fingerprint with your storage administrator before connecting.": (
        "連線前請向儲存管理員確認 SHA256 主機指紋。",
        "连接前请向存储管理员确认 SHA256 主机指纹。",
        "接続前にストレージ管理者へSHA256ホストフィンガープリントを確認してください。",
    ),
    "Could not load remote storage settings.": ("無法載入遠端儲存設定。", "无法加载远程存储设置。", "リモートストレージ設定を読み込めませんでした。"),
    "Create a remote vault": ("建立遠端保管庫", "创建远程保管库", "リモート保管庫を作成"),
    "Create and upload encrypted key": ("建立並上傳加密金鑰", "创建并上传加密密钥", "暗号鍵を作成してアップロード"),
    "Download and verify key": ("下載並驗證金鑰", "下载并验证密钥", "鍵をダウンロードして検証"),
    "Enter the separate vault passphrase you used to create this vault.": (
        "輸入你建立此保管庫時設定的保管庫密碼。",
        "输入你创建此保管库时设置的保管库密码。",
        "この保管庫の作成時に設定した保管庫パスフレーズを入力してください。",
    ),
    "FTPS uses explicit TLS by default. Specify port 990 for implicit TLS.": (
        "FTPS 預設使用顯式 TLS。隱式 TLS 請指定連接埠 990。",
        "FTPS 默认使用显式 TLS。隐式 TLS 请指定端口 990。",
        "FTPSは既定で明示的TLSを使用します。暗黙的TLSはポート990を指定してください。",
    ),
    "Join the existing vault": ("加入現有的保管庫", "加入现有的保管库", "既存の保管庫に参加"),
    "Lock remote vault on this device": ("在此裝置鎖定遠端保管庫", "在此设备锁定远程保管库", "この端末でリモート保管庫をロック"),
    "On the other device, open Encrypted remote sync and choose Pair a new device. Scan this request and compare the code on both screens.": (
        "在另一台裝置上開啟「加密遠端同步」並選擇「配對新裝置」。掃描此請求並比較兩個畫面上的代碼。",
        "在另一台设备上打开“加密远程同步”并选择“配对新设备”。扫描此请求并比较两个屏幕上的代码。",
        "もう一台の端末で暗号化リモート同期を開き、「新しい端末をペアリング」を選択します。このリクエストをスキャンし、両方の画面のコードを比較してください。",
    ),
    "Open notes": ("開啟筆記", "打开笔记", "ノートを開く"),
    "Pair a new device": ("配對新裝置", "配对新设备", "新しい端末をペアリング"),
    "Pair from an unlocked device": ("從已解鎖的裝置配對", "从已解锁的设备配对", "ロック解除済みの端末からペアリング"),
    "Pair with an unlocked device": ("與已解鎖的裝置配對", "与已解锁的设备配对", "ロック解除済みの端末とペアリング"),
    "Provider": ("供應商", "提供方", "プロバイダー"),
    "Re-enter vault passphrase": ("再次輸入保管庫密碼", "再次输入保管库密码", "保管庫パスフレーズを再入力"),
    "Remote storage operation failed.": ("遠端儲存操作失敗。", "远程存储操作失败。", "リモートストレージの操作に失敗しました。"),
    "Remote vault directory": ("遠端保管庫目錄", "远程保管库目录", "リモート保管庫のディレクトリ"),
    "Remote vault verified and unlocked": ("遠端保管庫已驗證並解鎖", "远程保管库已验证并解锁", "リモート保管庫を検証してロック解除しました"),
    "Scan the approved response": ("掃描已核准的回應", "扫描已批准的回应", "承認済みの応答をスキャン"),
    "Scan this response on the new device": ("在新裝置上掃描此回應", "在新设备上扫描此回应", "新しい端末でこの応答をスキャン"),
    f"SSH host fingerprint (SHA256:{ELL})": (
        "SSH 主機指紋（SHA256:…）",
        "SSH 主机指纹（SHA256:…）",
        "SSHホストフィンガープリント（SHA256:…）",
    ),
    "Storage password": ("儲存空間密碼", "存储空间密码", "ストレージパスワード"),
    "Storage username": ("儲存空間使用者名稱", "存储空间用户名", "ストレージのユーザー名"),
    "The encrypted key file was uploaded. Enter your vault passphrase again to download and unlock the stored key. If you leave now, you can join this vault later.": (
        "加密金鑰檔已上傳。請再次輸入保管庫密碼以下載並解鎖儲存的金鑰。如果現在離開，之後仍可加入此保管庫。",
        "加密密钥文件已上传。请再次输入保管库密码以下载并解锁保存的密钥。如果现在离开，之后仍可加入此保管库。",
        "暗号化された鍵ファイルをアップロードしました。保管庫パスフレーズをもう一度入力して保存された鍵をダウンロードし、ロック解除してください。今離れても後でこの保管庫に参加できます。",
    ),
    "This code is encrypted for the device you approved. The new device still needs its own storage credentials.": (
        "此代碼已為你核准的裝置加密。新裝置仍需要自己的儲存認證。",
        "此代码已为你批准的设备加密。新设备仍需要自己的存储凭据。",
        "このコードは承認した端末向けに暗号化されています。新しい端末には独自のストレージ認証情報が必要です。",
    ),
    "Unlock existing vault": ("解鎖現有保管庫", "解锁现有保管库", "既存の保管庫をロック解除"),
    "Uploaded {uploaded}, downloaded {downloaded}, branches {branches}": (
        "已上傳 {uploaded}，已下載 {downloaded}，分支 {branches}",
        "已上传 {uploaded}，已下载 {downloaded}，分支 {branches}",
        "アップロード{uploaded}、ダウンロード{downloaded}、分岐{branches}",
    ),
    "Vault passphrase": ("保管庫密碼", "保管库密码", "保管庫パスフレーズ"),
    "Verify the uploaded key": ("驗證已上傳的金鑰", "验证已上传的密钥", "アップロードした鍵を検証"),
    "Your vault is unlocked on this device. Your notes stay available offline.": (
        "此裝置上的保管庫已解鎖。你的筆記仍可離線使用。",
        "此设备上的保管库已解锁。你的笔记仍可离线使用。",
        "この端末の保管庫はロック解除されています。ノートはオフラインでも利用できます。",
    ),
    "Connect to your storage provider. The storage password and the vault passphrase are separate.": (
        "連線至你的儲存供應商。儲存空間密碼與保管庫密碼是分開的。",
        "连接至你的存储提供方。存储空间密码与保管库密码是分开的。",
        "ストレージプロバイダーに接続します。ストレージのパスワードと保管庫パスフレーズは別物です。",
    ),
    "Optional encrypted sync over WebDAV, FTP, SFTP, or FTPS; notes remain available offline.": (
        "可選的加密同步，支援 WebDAV、FTP、SFTP 或 FTPS；筆記仍可離線使用。",
        "可选的加密同步，支持 WebDAV、FTP、SFTP 或 FTPS；笔记仍可离线使用。",
        "WebDAV・FTP・SFTP・FTPS による任意の暗号化同期。ノートはオフラインでも利用できます。",
    ),
    "FTP sends your storage username and password without transport encryption. Use SFTP, FTPS, or HTTPS WebDAV if available. Vault files are still encrypted on this device.": (
        "FTP 會以未加密方式傳送你的儲存使用者名稱與密碼。如可行，請使用 SFTP、FTPS 或 HTTPS WebDAV。保管庫檔案在此裝置上仍會加密。",
        "FTP 会以未加密方式发送你的存储用户名与密码。如可行，请使用 SFTP、FTPS 或 HTTPS WebDAV。保管库文件在此设备上仍会加密。",
        "FTPはストレージのユーザー名とパスワードを暗号化せずに送信します。可能であればSFTP・FTPS・HTTPS WebDAVを使用してください。保管庫ファイルはこの端末上で暗号化されたままです。",
    ),
}


def unescape(value: str) -> str:
    return value.replace('\\"', '"').replace("\\\\", "\\")


def fill(locale: str, index: int) -> int:
    path = Path(f"locale/{locale}.po")
    text = path.read_text(encoding="utf-8")
    filled = 0
    missing = []

    def replace(match: re.Match) -> str:
        nonlocal filled
        msgid = unescape(match.group(2))
        translation = T.get(msgid)
        if translation is None:
            missing.append(msgid)
            return match.group(0)
        value = translation[index].replace('"', '\\"')
        filled += 1
        context = match.group(3) or ""
        return f'{match.group(1)}{context}msgstr "{value}"'

    pattern = re.compile(r'^(msgid "((?:[^"\\]|\\.)*)"\n(msgctxt[^\n]*\n)?)msgstr ""$', re.M)
    text = pattern.sub(replace, text)
    path.write_bytes(text.encode("utf-8"))
    print(locale, "filled", filled, "untranslated", len(set(missing)))
    for item in sorted(set(missing)):
        print("   ", repr(item))
    return filled


# Common upstream strings that are still English in the new catalogs even
# though the AI screens rely on them. Only filled when msgstr == msgid.
COMMON = {
    "Test connection": ("測試連線", "测试连接", "接続テスト"),
    "Save": ("儲存", "保存", "保存"),
    "Privacy": ("隱私", "隐私", "プライバシー"),
    "Send": ("傳送", "发送", "送信"),
    "Copy": ("複製", "复制", "コピー"),
    "Add": ("新增", "添加", "追加"),
    "Remove": ("移除", "移除", "削除"),
    "Cancel": ("取消", "取消", "キャンセル"),
    "Done": ("完成", "完成", "完了"),
}


def fill_common(locale: str, index: int) -> int:
    path = Path(f"locale/{locale}.po")
    text = path.read_text(encoding="utf-8")
    filled = 0

    def replace(match: re.Match) -> str:
        nonlocal filled
        msgid = unescape(match.group(2))
        translation = COMMON.get(msgid)
        if translation is None or unescape(match.group(4)) != msgid:
            return match.group(0)
        filled += 1
        return f'{match.group(1)}{match.group(3) or ""}msgstr "{translation[index]}"'

    pattern = re.compile(r'^(msgid "((?:[^"\\]|\\.)*)"\n(msgctxt[^\n]*\n)?)msgstr "(.*)"$', re.M)
    text = pattern.sub(replace, text)
    path.write_bytes(text.encode("utf-8"))
    print(locale, "common filled", filled)
    return filled


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    for locale, index in (("zh-Hant", 0), ("zh-Hans", 1), ("ja", 2)):
        fill(locale, index)
        fill_common(locale, index)
