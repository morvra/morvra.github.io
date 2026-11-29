// getDataWorkflowy.js - WorkflowyのノードをHTMLリストとして出力

const fs = require('fs');
const path = require('path');
const fetch = globalThis.fetch || require('node-fetch').default;


// MarkdownリンクおよびHTMLリンクからテキストのみを抽出する関数
function stripMarkdownLinks(text) {
    // 1. Markdown形式 [テキスト](URL) -> テキスト
    let replaced = text.replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1');
    
    // 2. HTML形式 <a href="...">テキスト</a> -> テキスト
    // タグの中身($1)だけを残してタグを削除
    replaced = replaced.replace(/<a\s[^>]*>(.*?)<\/a>/gi, '$1');
    
    return replaced;
}

// HTMLデコード関数 (escapeHtmlの逆)
function unescapeHtml(text) {
    if (typeof text !== 'string') return text;
    return text
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#039;/g, "'");
}

// HTMLエスケープ関数
function escapeHtml(text) {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}

// コードブロック用: & < > のみエスケープ（" ' は不要）
function escapeHtmlForCode(text) {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}

// ヘルパー関数: HTML文字列から外側の<p>タグを除去
function stripParagraphTags(html) {
    const trimmedHtml = html.trim();
    if (trimmedHtml.startsWith('<p>') && trimmedHtml.endsWith('</p>')) {
        const innerContent = trimmedHtml.substring(3, trimmedHtml.length - 4);
        
        if (!innerContent.includes('<p>')) {
            return innerContent; // 外側の<p>を剥がした中身を返す
        }
    }
    // 条件に一致しない場合は、元のHTMLをそのまま返す
    return html;
}

// MarkdownをHTMLに変換する関数
function markdownToHTML(markdown) {
    // まずHTMLデコードを行う
    const decodedMarkdown = unescapeHtml(markdown);
    
    const lines = decodedMarkdown.split('\n'); // デコード後の文字列を分割
    let html = '';

    let inBlockquote = false;
    let inList = false;
    let listItems = [];

    // URLから <a> タグを抽出するヘルパー関数
    const extractUrl = (url) => {
        const linkMatch = url.match(/<a href="(.+?)">.+?<\/a>/);
        if (linkMatch && linkMatch[1]) {
            return linkMatch[1];
        }
        return url;
    };

    lines.forEach((line, index) => {
        if (line.startsWith('// ')) {
            return;
        }
        if (line.startsWith('> ')) { // (デコードされたので > でOK)
            if (inList) {
                html += '</ul>';
                inList = false;
                listItems = [];
            }
            if (!inBlockquote) {
                html += '<blockquote>';
                inBlockquote = true;
            }
            html += `<p>${line.replace(/^> /, '')}</p>`;
        } else {
            if (inBlockquote) {
                html += '</blockquote>';
                inBlockquote = false;
            }

            if (line.startsWith('・')) {
                if (!inList) {
                    html += '<ul>';
                    inList = true;
                }
                
                // リスト内のリンク処理
                const listItemContent = line.replace(/^・/, '').replace(/\[(.*?)\]\((.*?)\)/g, (match, text, url) => {
                    const finalUrl = extractUrl(url); // URLを抽出

                    if (!finalUrl.includes('https://workflowy.com/')) {
                        return `<a href="${finalUrl}" target="_blank">${text}</a>`;
                    } else {
                        return `<a href="${finalUrl}">${text}</a>`;
                    }
                });
                listItems.push(listItemContent);

                if (!lines[index + 1] || !lines[index + 1].startsWith('・')) {
                    html += '<li>' + listItems.join('</li><li>') + '</li>';
                    html += '</ul>';
                    inList = false;
                    listItems = [];
                }
            } else {
                if (inList) {
                    html += '</ul>';
                    inList = false;
                    listItems = [];
                }

                // HTMLタグかどうかを先に判定
                if (line.trim().startsWith('<')) {
                    // WorkflowyがHTML属性値内のURLを<a>タグに自動変換している場合のみ、生のURLに戻す
                    let finalLine = line.replace(/<a\s+href=["']([^"']+)["'][^>]*>(.*?)<\/a>/g, (match, href, text) => {
                        return text.trim() === href.trim() ? href : match;
                    });

                    // ブロックレベル要素は<p>タグで囲まない（iframeなど）
                    const firstTag = ((finalLine.trim().match(/^<(\w[\w-]*)/) || [])[1] || '').toLowerCase();
                    const blockTags = new Set([
                        'iframe', 'div', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
                        'ul', 'ol', 'li', 'blockquote', 'pre', 'figure',
                        'video', 'audio', 'section', 'article', 'aside',
                        'header', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr'
                    ]);

                    if (blockTags.has(firstTag)) {
                        html += finalLine;
                    } else {
                        html += `<p>${finalLine}</p>`;
                    }
                } else {
                    // HTMLタグでなかった行だけをMarkdown処理する
                    if (line.startsWith('#')) {
                        const level = line.match(/^#+/)[0].length;
                        const text = line.replace(/^#+\s*/, '');
                        html += `<h${level}>${text}</h${level}>`;
                    } else if (line === '---') {
                        html += '<hr>';
                    } else if (line.startsWith('```')) {
                        let codeBlockContent = '';
                        let i = index + 1;
                        while (i < lines.length && !lines[i].startsWith('```')) {
                            codeBlockContent += lines[i] + '\n';
                            i++;
                        }
                        html += `<pre><code>${escapeHtml(codeBlockContent.trim())}</code></pre>`;
                        index = i;
                    
                    // 画像処理
                    } else if (/\!\[.*?\]\((.*?)\)/.test(line)) {
                        const replacedLine = line.replace(/\!\[(.*?)\]\((.*?)\)/g, (match, alt, url) => {
                            if (!alt) alt = 'Image';
                            const finalUrl = extractUrl(url); // URLを抽出
                            return `<img src="${finalUrl}" alt="${alt}">`;
                        });
                        html += `<p>${replacedLine}</p>`;

                    // リンク処理
                    } else if (/\[.*?\]\((.*?)\)/.test(line)) {
                        html += `<p>${line.replace(/\[(.*?)\]\((.*?)\)/g, (match, text, url) => {
                            const finalUrl = extractUrl(url); // URLを抽出
                            
                            if (!finalUrl.includes('https://workflowy.com/')) {
                                return `<a href="${finalUrl}" target="_blank">${text}</a>`;
                            } else {
                                return `<a href="${finalUrl}">${text}</a>`;
                            }
                        })}</p>`;
                    } else if (/\*\*|\`|\*|_/.test(line)) {
                        html += `<p>${line
                            .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
                            .replace(/\`(.*?)\`/g, '<code>$1</code>')
                            .replace(/\*(.*?)\*/g, '<em>$1</em>')}</p>`;
                    } else if (line.trim() !== '') {
                        html += `<p>${line}</p>`;
                    }
                }
            }
        }
    });

    if (inBlockquote) {
        html += '</blockquote>';
    }
    if (inList) {
        html += '</ul>';
    }

    return html;
}

// ============================================================
// 脚注処理: [^テキスト] を脚注参照に変換し、末尾に脚注リストを追加
// ============================================================

/**
 * 記事本文HTML全体を受け取り、[^テキスト] を脚注に変換する。
 * - 本文中: <sup class="footnote-ref"> に変換
 * - 末尾: <div class="footnotes"> に脚注リストを追加
 *
 * @param {string} html - getBody() が生成した記事本文HTML
 * @returns {string} 脚注処理済みのHTML
 */
function processFootnotes(html) {
    const footnotes = [];
    let counter = 0;

    // コードブロック（<pre>...</pre>）を一時的に退避させ、脚注変換の対象から除外する
    const codeBlocks = [];
    const htmlWithoutCode = html.replace(/<pre>[\s\S]*?<\/pre>/g, (match) => {
        codeBlocks.push(match);
        return `\u0000CODEBLOCK${codeBlocks.length - 1}\u0000`;
    });

    // リンクをHTMLに変換するヘルパー (脚注リスト用)
    // WorkflowyネイティブHTMLリンクはそのまま通し、Markdownリンクを<a>に変換する
    const renderLinks = (text) => {
        return text.replace(/\[([^\]]+)\]\(([^\)]+)\)/g,
            (m, t, u) => `<a href="${u}" target="_blank">${t}</a>`);
    };

    // リンクを除去してプレーンテキストにするヘルパー (title属性＝ツールチップ用)
    const stripLinks = (text) => {
        return text
            .replace(/<a\s[^>]*>(.*?)<\/a>/gi, '$1')  // WorkflowyネイティブHTMLリンク
            .replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1'); // Markdownリンク
    };

    // [^テキスト] を脚注参照に置換（コードブロックを除いた本文だけが対象）
    const processed = htmlWithoutCode.replace(/\[\^([^\]]+)\]/g, (match, text) => {
        counter++;
        const trimmed = text.trim();
        footnotes.push({ num: counter, text: trimmed });
        return `<sup class="footnote-ref" id="fnref-${counter}">` +
               `<a href="#fn-${counter}" title="${stripLinks(trimmed)}">${counter}</a>` +
               `</sup>`;
    });

    // 退避させておいたコードブロックを元の位置に戻す
    const restored = processed.replace(/\u0000CODEBLOCK(\d+)\u0000/g, (m, i) => codeBlocks[Number(i)]);

    if (footnotes.length === 0) return restored;

    // 脚注リストを末尾に追加 (リンクはHTML変換して出力)
    const fnItems = footnotes.map(fn =>
        `<li id="fn-${fn.num}">${renderLinks(fn.text)} ` +
        `<a href="#fnref-${fn.num}" class="footnote-back">↩</a></li>`
    ).join('\n');

    return restored +
        `<div class="footnotes"><hr><ol>\n${fnItems}\n</ol></div>`;
}

// WorkflowyのURLを条件に応じて変換またはテキスト化する関数
// articleUUIDs: articleノードのUUIDセット（article/pieceでフォルダを振り分けるために使用）
// conceptUuidToSlug: (省略可) 概念ノードのUUID -> slug の Map。指定時は概念ノードへのリンクを /concepts/{slug}.html に変換する
function replaceWorkflowyUrls(body, shortIdToUuidMap, publicUUIDs, articleUUIDs, conceptUuidToSlug) {
    // <a href="https://workflowy.com/#/shortId">text</a> の形式をキャプチャ
    const linkPattern = /<a\s+href=["']https:\/\/workflowy\.com\/#\/([a-zA-Z0-9-]+)["'][^>]*>(.*?)<\/a>/g;

    return body.replace(linkPattern, (match, shortId, linkText) => {
        // MapからUUIDを探す
        const uuid = shortIdToUuidMap[shortId];

        // UUIDが見つかる、かつ 公開リスト(publicUUIDs)に含まれている場合
        if (uuid && publicUUIDs.has(uuid)) {
            // article か piece かでフォルダを振り分けて新URL形式で出力
            const folder = articleUUIDs.has(uuid) ? 'articles' : 'pieces';
            return `<a href="/${folder}/${uuid}.html">${linkText}</a>`;
        } else if (uuid && conceptUuidToSlug && conceptUuidToSlug.has(uuid)) {
            // 概念ノードへのリンク
            return `<a href="/concepts/${conceptUuidToSlug.get(uuid)}.html">${linkText}</a>`;
        } else {
            // 非公開または存在しないノードへのリンクは、素のテキストのみを返す
            return linkText;
        }
    });
}

// 指定したタグを持つノードを取得する関数
function getNodesByTag(nodes, tagName) {
    return nodes.filter(node => {
        const hasTagInName = node.name && node.name.includes(`#${tagName}`);
        const hasTagInNote = node.note && node.note.includes(`#${tagName}`);
        return hasTagInName || hasTagInNote;
    });
}

// ノードのnoteからメタデータを抽出する関数
function getMetadata(node) {
    let date = '';

    // ノードのnoteプロパティのみを参照
    const rawNote = node.note;
    if (!rawNote) return { date: '' };

    // HTMLデコードを適用
    const note = unescapeHtml(rawNote);
    
    const lines = note.split('\n');

    for (const line of lines) {
        const trimmedLine = line.trim();

        // --- 日付抽出のための共通正規表現 ---
        
        // 1. Workflowy <time>タグ (時刻属性 startHour等 があっても許容するように .*? を追加)
        const timeTagRegex = /<time\s+startYear="(\d{4})"\s+startMonth="(\d{1,2})"\s+startDay="(\d{1,2})".*?>/;
        
        // 2. Workflowy リンク形式 [[YYYY-MM-DD]]
        const linkDateRegex = /\[\[(\d{4}-\d{2}-\d{2})\]\]/;
        
        // 3. プレーンテキスト YYYY-MM-DD (後ろに時刻が続いても先頭の日付部分だけ取る)
        const plainDateRegex = /(\d{4}-\d{2}-\d{2})/;

        
        // --- パターンA: "date:" で始まる明示的な指定 ---
        if (trimmedLine.startsWith('date:')) {
            let rawDate = trimmedLine.replace('date:', '').trim();
            
            const timeMatch = rawDate.match(timeTagRegex);
            if (timeMatch) {
                const month = String(timeMatch[2]).padStart(2, '0');
                const day = String(timeMatch[3]).padStart(2, '0');
                return { date: `${timeMatch[1]}-${month}-${day}` }; 
            }

            const wfMatch = rawDate.match(linkDateRegex);
            if (wfMatch) return { date: wfMatch[1] }; 
            
            const plainMatch = rawDate.match(plainDateRegex);
            if (plainMatch) return { date: plainMatch[1] }; 
        }

        // --- パターンB: 行の先頭が日付形式で始まっている場合 (シンプル形式) ---
        
        // 1. <time>タグで始まる行
        const timeTagStartMatch = trimmedLine.match(new RegExp('^' + timeTagRegex.source));
        if (timeTagStartMatch) {
            const month = String(timeTagStartMatch[2]).padStart(2, '0');
            const day = String(timeTagStartMatch[3]).padStart(2, '0');
            return { date: `${timeTagStartMatch[1]}-${month}-${day}` };
        }

        // 2. [[YYYY-MM-DD]] で始まる行
        const wfDateStartMatch = trimmedLine.match(/^\[\[(\d{4}-\d{2}-\d{2})\]\]/);
        if (wfDateStartMatch) {
            return { date: wfDateStartMatch[1] };
        }

        // 3. YYYY-MM-DD で始まる行 (時刻 "11:00" 等が後ろにあってもここでマッチ)
        const plainDateStartMatch = trimmedLine.match(/^(\d{4}-\d{2}-\d{2})/);
        if (plainDateStartMatch) {
            return { date: plainDateStartMatch[1] };
        }
    }

    return { date };
}

// タグを取得する関数
function getTags(note) {
    if (!note) {
        return [];
    }

    // HTMLエンティティをデコード (例: &gt; -> >)
    const decodedNote = unescapeHtml(note);
    // Unicode対応のタグ抽出正規表現 (行のどこにあってもマッチ)
    const tagRegex = /#([\p{L}\p{N}\-_]+)/gu;
    const extractedTags = [];
    let match;

    while ((match = tagRegex.exec(decodedNote)) !== null) {
        extractedTags.push(match[1]);
    }
    // システム用タグ(#article, #piece)を除外し、重複を削除して返す
    const uniqueTags = [...new Set(extractedTags)];
    return uniqueTags.filter(tag => tag !== 'article' && tag !== 'piece');
}

// Workflowyのノードから子ノードを取得するヘルパー関数
function getChildren(nodeId, allNodes) {
    return allNodes
        .filter(node => node.parent_id === nodeId)
        .sort((a, b) => a.priority - b.priority);
}

// 再帰ヘルパー関数: ネストされたHTMLリストを構築
function buildNestedListHtml(node, allNodes) {
    // <a href="URL">テキスト</a> 形式（Workflowyネイティブ）をそのまま通し、
    // [テキスト](URL) 形式（Markdown）も <a> タグに変換する
    const extractUrl = (url) => {
        const m = url.match(/<a href="(.+?)">.+?<\/a>/);
        return m ? m[1] : url;
    };

    let itemContentHtml = unescapeHtml(node.name)
        // WorkflowyネイティブHTMLリンクをそのまま保持
        .replace(/<a\s+href=["']([^"']+)["'][^>]*>(.*?)<\/a>/g,
            (m, url, text) => `<a href="${url}" target="_blank">${text}</a>`)
        // Markdownリンクを変換
        .replace(/\[([^\]]+)\]\(([^\)]+)\)/g,
            (m, text, url) => {
                const finalUrl = extractUrl(url);
                return `<a href="${finalUrl}" target="_blank">${text}</a>`;
            })
        .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
        .replace(/`(.*?)`/g,      '<code>$1</code>');

    let listItemHtml = `<li>${itemContentHtml}`;

    const children = getChildren(node.id, allNodes);
    if (children.length > 0) {
        listItemHtml += '<ul>';
        children.forEach(childNode => {
            listItemHtml += buildNestedListHtml(childNode, allNodes);
        });
        listItemHtml += '</ul>';
    }
    listItemHtml += '</li>';
    return listItemHtml;
}

// 本文を取得する関数
function getBody(allNodes, rootNode) {
    let htmlOutput = '';
    
    const children = getChildren(rootNode.id, allNodes);
    if (children.length > 0) {
        children.forEach(childNode => {
            htmlOutput += processNodeSubtree(childNode, allNodes);
        });
    }
    return htmlOutput;
}

// ヘルパー関数: 個々のノードとそのサブツリーをHTMLに変換
function processNodeSubtree(currentNode, allNodes) {
    let nodeHtml = '';

    const layoutMode = (currentNode.data && currentNode.data.layoutMode) ? currentNode.data.layoutMode : 'bullets';

    if (layoutMode === 'h1' || layoutMode === 'h2' || layoutMode === 'h3') {
        const level = layoutMode.charAt(1);
        const content = stripParagraphTags(markdownToHTML(currentNode.name));
        nodeHtml += `<h${level}>${content}</h${level}>`;
        
        if (currentNode.note) {
            const noteContentToRender = currentNode.note
                .split('\n')
                .filter(line => !line.startsWith('date:') && !line.startsWith('tag:'))
                .join('\n')
                .trim();
            
            if (noteContentToRender !== '') {
                nodeHtml += markdownToHTML(noteContentToRender);
            }
        }
        
        const children = getChildren(currentNode.id, allNodes);
        if (children.length > 0) {
            children.forEach(childNode => {
                nodeHtml += processNodeSubtree(childNode, allNodes);
            });
        }

    } else if (layoutMode === 'quote-block') {
        const content = stripParagraphTags(markdownToHTML(currentNode.name));
        nodeHtml += `<blockquote><p>${content}</p></blockquote>`;

        if (currentNode.note) {
            const noteContentToRender = currentNode.note
                .split('\n')
                .filter(line => !line.startsWith('date:') && !line.startsWith('tag:'))
                .join('\n')
                .trim();
            
            if (noteContentToRender !== '') {
                nodeHtml += `<blockquote>${markdownToHTML(noteContentToRender)}</blockquote>`;
            }
        }
        
        const children = getChildren(currentNode.id, allNodes);
        if (children.length > 0) {
            children.forEach(childNode => {
                nodeHtml += processNodeSubtree(childNode, allNodes);
            });
        }

    } else if (layoutMode === 'code-block') {
        nodeHtml += `<pre><code>${escapeHtmlForCode(unescapeHtml(currentNode.name))}</code></pre>`;

        if (currentNode.note) {
            const noteContentToRender = currentNode.note
                .split('\n')
                .filter(line => !line.startsWith('date:') && !line.startsWith('tag:'))
                .join('\n')
                .trim();
            
            if (noteContentToRender !== '') {
                nodeHtml += markdownToHTML(noteContentToRender);
            }
        }

        const children = getChildren(currentNode.id, allNodes);
        if (children.length > 0) {
            children.forEach(childNode => {
                nodeHtml += processNodeSubtree(childNode, allNodes);
            });
        }

    } else if (currentNode.name.trim().toLowerCase() === 'li') {
        const children = getChildren(currentNode.id, allNodes);
        if (children.length > 0) {
            nodeHtml += '<ul>';
            children.forEach(childNode => {
                nodeHtml += buildNestedListHtml(childNode, allNodes);
            });
            nodeHtml += '</ul>';
        }

    } else {
        nodeHtml += markdownToHTML(currentNode.name);
        
        if (currentNode.note) {
            const noteContentToRender = currentNode.note
                .split('\n')
                .filter(line => !line.startsWith('date:') && !line.startsWith('tag:'))
                .join('\n')
                .trim();
            
            if (noteContentToRender !== '') {
                nodeHtml += markdownToHTML(noteContentToRender);
            }
        }

        const children = getChildren(currentNode.id, allNodes);
        if (children.length > 0) {
            children.forEach(childNode => {
                nodeHtml += processNodeSubtree(childNode, allNodes);
            });
        }
    }
    return nodeHtml;
}

// ============================================================
// RSSフィードを生成する関数
// 既存 rss.xml にニュース日付ページのエントリがあれば保持してマージする
// ============================================================
function generateRSS(articles) {
    const BASE_URL = 'https://morvra.github.io';
    const RSS_PATH = 'rss.xml';

    // 既存 rss.xml からニュースエントリ (/news/ を含む guid) を抽出して保持
    let existingNewsItems = '';
    if (fs.existsSync(RSS_PATH)) {
        const existing = fs.readFileSync(RSS_PATH, 'utf8');
        const matches = existing.match(/<item>[\s\S]*?<\/item>/g) || [];
        existingNewsItems = matches
            .filter(item => item.includes(`${BASE_URL}/news/`))
            .join('\n        ');
        if (existingNewsItems) existingNewsItems = '        ' + existingNewsItems;
    }

    // 記事エントリを生成
    let articleItems = '';
    articles.forEach(article => {
        articleItems += `
        <item>
          <title>${article.title}</title>
          <link>${BASE_URL}/articles/${article.id}.html</link>
          <description><![CDATA[${article.body}]]></description>
          <pubDate>${new Date(article.date).toUTCString()}</pubDate>
          <guid isPermaLink="true">${BASE_URL}/articles/${article.id}.html</guid>
        </item>`;
    });

    const rssFeed = `<?xml version="1.0" encoding="UTF-8" ?>
    <rss version="2.0">
      <channel>
        <title>morvra lists</title>
        <link>${BASE_URL}/</link>
        <description>morvraが何でも書く場所</description>
        <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
        <language>ja-jp</language>
${existingNewsItems}
${articleItems}
      </channel>
    </rss>`;

    return rssFeed;
}

// ============================================================
// SSG: 記事一覧HTMLフラグメントを生成する関数
// ============================================================

/**
 * articles配列からトップページ用の記事一覧HTMLフラグメントを生成し
 * articlelist.html として書き出す。
 * articlelist.js はこのファイルをfetchしてinnerHTMLで流し込むだけでよい。
 *
 * @param {Array} articles - articlesの配列（id, title, date を使用）
 */
function generateArticleListHtml(articles) {
    const currentYear = new Date().getFullYear();

    // 日付の新しい順にソート
    const sorted = [...articles].sort((a, b) => new Date(b.date) - new Date(a.date));

    // 年ごとにグループ化
    const groupedByYear = {};
    sorted.forEach(article => {
        const year = new Date(article.date).getFullYear();
        if (!groupedByYear[year]) groupedByYear[year] = [];
        groupedByYear[year].push(article);
    });

    // 年を新しい順にソート
    const sortedYears = Object.keys(groupedByYear).sort((a, b) => b - a);

    let html = '';
    sortedYears.forEach(year => {
        const isCurrentYear = (parseInt(year) === currentYear);
        const collapseClass = isCurrentYear ? '' : 'collapsed';
        const iconClass    = isCurrentYear ? 'fa-chevron-down' : 'fa-chevron-right';

        html += `<li class="year-group">
<h3 class="year-header${isCurrentYear ? ' active-year' : ''}" data-year="${year}">
${year}年 <i class="fa ${iconClass}"></i>
</h3>
<ul class="article-sub-list ${collapseClass}">
`;
        groupedByYear[year].forEach(({ id, title, date }) => {
            html += `<li><a href="/articles/${id}.html">${title}</a><span class="article-date">(${date})</span></li>\n`;
        });

        html += `</ul>\n</li>\n`;
    });

    fs.writeFileSync('articlelist.html', html, 'utf8');
    console.log('articlelist.html generated.');
}

// ============================================================
// SSG: 静的HTMLファイルを生成する関数
// ============================================================

/**
 * article_template.html を読み込み、プレースホルダーを置換して
 * 個別の静的HTMLファイルを書き出す。
 *
 * @param {Array}  items      - articles または pieces の配列
 * @param {string} outputDir  - 書き出し先ディレクトリ ('articles' | 'pieces')
 * @param {string} template   - article_template.html の内容
 * @param {Array}  allItems   - 関連記事検索用の全コンテンツ（articles + pieces）
 * @param {Set}    articleIds - article/piece振り分け用のarticle UUIDセット
 * @param {Map}    [conceptSlugByTitle] - (省略可) 概念タイトル -> slug。同名のタグは概念ページへリンクする
 * @param {Map}    [conceptBacklinks] - (省略可) ページID -> [{slug, title}]。関連記事リストの先頭に載せる概念ページ
 */
function generateStaticHtmlFiles(items, outputDir, template, allItems, articleIds, headerHtml, footerHtml, conceptSlugByTitle, conceptBacklinks) {
    // 出力先ディレクトリが存在しない場合は作成
    if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
        console.log(`Created directory: ${outputDir}/`);
    }

    let count = 0;
    for (const item of items) {
        // --- {{DESCRIPTION}}: 本文HTMLからタグを除去して先頭120文字 ---
        const plainText = item.body.replace(/<[^>]*>?/gm, '');
        const description = escapeHtml(plainText.substring(0, 120).trim() + '...');

        // --- {{TAGS}}: タグをリンクに変換（絶対パス）---
        const tagsHtml = (item.tags && item.tags.length > 0)
            ? item.tags.map(tag => {
                // 同名の概念ページがあるタグは概念ページへ、無ければ従来どおりタグページへ
                const conceptSlug = conceptSlugByTitle && conceptSlugByTitle.get(normalizeTagKey(tag));
                const href = conceptSlug ? `/concepts/${conceptSlug}.html` : `/tag?tag=${escapeHtml(tag)}`;
                return `<a href="${href}">${escapeHtml(tag)}</a>`;
            }).join(', ')
            : '';

        // --- {{RELATED}}: 関連記事リストを生成 ---
        //   1. このページを関連ページとして載せている概念ページ (バックリンク。全件・先頭)
        //   2. 共通タグを持つ記事/Piece (最大5件・ランダム)
        //   各行の先頭に種別 (concept / article / piece) を色付きで表示する (CSSは .page-type)
        let relatedHtml = '';
        const relatedItems = [];

        const conceptLinks = (conceptBacklinks && conceptBacklinks.get(item.id)) || [];
        conceptLinks.forEach(c => {
            relatedItems.push(`<li class="related-concept"><span class="page-type type-concept">concept</span> <a href="/concepts/${c.slug}.html">${escapeHtml(c.title)}</a></li>`);
        });

        if (item.tags && item.tags.length > 0) {
            const related = allItems.filter(other =>
                other.id !== item.id &&
                other.tags &&
                other.tags.some(tag => item.tags.includes(tag))
            );

            if (related.length > 0) {
                related.sort(() => 0.5 - Math.random());
                const relatedSliced = related.slice(0, 5);
                relatedSliced.forEach(r => {
                    const folder = articleIds.has(r.id) ? 'articles' : 'pieces';
                    const type = folder === 'articles' ? 'article' : 'piece';
                    relatedItems.push(`<li><span class="page-type type-${type}">${type}</span> <a href="/${folder}/${r.id}.html">${escapeHtml(r.title)}</a></li>`);
                });
            }
        }

        if (relatedItems.length > 0) {
            relatedHtml = `<div id="related-articles">\n<h2>関連記事</h2>\n<ul>\n${relatedItems.join('\n')}\n</ul>\n</div>`;
        }

        // --- プレースホルダーを一括置換 ---
        const html = template
            .replace(/\{\{TITLE\}\}/g,       escapeHtml(item.title))
            .replace(/\{\{DATE\}\}/g,        escapeHtml(item.date))
            .replace(/\{\{TAGS\}\}/g,        tagsHtml)
            .replace(/\{\{DESCRIPTION\}\}/g, description)
            .replace(/\{\{BODY\}\}/g,        item.body)
            .replace(/\{\{RELATED\}\}/g,     relatedHtml)
            .replace(/\{\{HEADER\}\}/g,      headerHtml)
            .replace(/\{\{FOOTER\}\}/g,      footerHtml);

        const filePath = path.join(outputDir, `${item.id}.html`);
        fs.writeFileSync(filePath, html, 'utf8');
        count++;
    }

    console.log(`Generated ${count} HTML file(s) in ${outputDir}/`);
}

// ============================================================
// 概念ページ (#concept) 関連
// 既存のArticle/Piece処理とは独立した関数群。
//   - 概念ノードの収集 (タイトル・slug)
//   - Article/Piece本文中の [概念名] のリンク化 (概念ページが無ければカッコを外す)
//   - 概念ページごとの「関連するページ」収集
//   - concept_template.html を使った /concepts/{slug}.html の生成
// ============================================================

const CONCEPT_TAG_REGEX = /#concept(?![\p{L}\p{N}\-_])/u;
const CONCEPT_TEMPLATE_PATH = 'concept_template.html';
const CONCEPT_INDEX_TEMPLATE_PATH = 'concept_index_template.html'; // 一覧ページ用テンプレート
const CONCEPT_INDEX_OUTPUT = 'concept.html';                      // 一覧ページの出力先 (/concept.html)
const CONCEPT_INDEX_TITLE = '概念ページ';                              // 一覧ページの名称 (タイトル・各ページからのリンク文字列)
const CONCEPT_OUTPUT_DIR = 'concepts';
const CONCEPT_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

// HTMLエンティティを広めにデコードする (概念名マッチ・description生成用)
function decodeHtmlEntities(text) {
    const fromCode = (code, original) => {
        try { return String.fromCodePoint(code); } catch (e) { return original; }
    };
    return String(text)
        .replace(/&#[xX]([0-9a-fA-F]+);/g, (m, h) => fromCode(parseInt(h, 16), m))
        .replace(/&#(\d+);/g, (m, d) => fromCode(parseInt(d, 10), m))
        .replace(/&nbsp;/g, ' ')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&'); // &amp; は最後 (二重デコード防止)
}

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 概念名比較用の正規化 (エンティティのデコード + 空白の正規化)
function normalizeConceptKey(text) {
    return decodeHtmlEntities(text).replace(/\s+/g, ' ').trim();
}

// タグと概念名の照合用キー (タグは小文字運用・概念名は正式名称のため、大文字小文字を区別しない)
function normalizeTagKey(text) {
    return normalizeConceptKey(text).toLowerCase();
}

// ノードのnoteから `slug: xxx` を取得する
function getConceptSlug(note) {
    if (!note) return { found: false, value: '' };
    const lines = unescapeHtml(note).split('\n');
    for (const line of lines) {
        const m = line.trim().match(/^slug:\s*(.*)$/i);
        if (m) return { found: true, value: m[1].trim() };
    }
    return { found: false, value: '' };
}

// 概念ノードのタイトルを取得する (#concept を除外し、リンク・タグ・エンティティを整理)
function getConceptTitle(name) {
    let title = (name || '').replace(/#concept(?![\p{L}\p{N}\-_])/gu, '');
    title = stripMarkdownLinks(title);
    title = title.replace(/<[^>]*>/g, '');
    title = decodeHtmlEntities(title);
    return title.replace(/\s+/g, ' ').trim();
}

/**
 * #concept タグを持つノードから、生成対象の概念の一覧を作る。
 * - slug が無い / 不正な形式のノードは除外 (警告)
 * - slug が重複しているノードは、重複するもの全てを除外 (警告)
 * - タイトルが重複している場合は先に出現したものだけを [概念名] のリンク先にする (警告)
 *
 * @returns {Array<{id: string, node: object, title: string, slug: string}>}
 */
function collectConcepts(allNodes, publicUUIDs) {
    const candidates = [];

    for (const node of allNodes) {
        const tagged = CONCEPT_TAG_REGEX.test(node.name || '') || CONCEPT_TAG_REGEX.test(node.note || '');
        if (!tagged) continue;

        const label = `"${(node.name || '').trim()}" (id: ${node.id})`;

        if (publicUUIDs.has(node.id)) {
            console.warn(`Warning: Concept node ${label} is also an article/piece. Skipping as a concept.`);
            continue;
        }

        const title = getConceptTitle(node.name);
        if (!title) {
            console.warn(`Warning: Concept node ${label} has an empty title. Skipping.`);
            continue;
        }

        const { found, value } = getConceptSlug(node.note);
        if (!found || !value) {
            console.warn(`Warning: Concept "${title}" (id: ${node.id}) has no slug. Skipping.`);
            continue;
        }
        if (!CONCEPT_SLUG_PATTERN.test(value)) {
            console.warn(`Warning: Concept "${title}" has an invalid slug "${value}" (lowercase letters, digits and hyphens only). Skipping.`);
            continue;
        }

        candidates.push({ id: node.id, node, title, slug: value });
    }

    // slug重複: 重複しているものは全て除外
    const slugCounts = new Map();
    candidates.forEach(c => slugCounts.set(c.slug, (slugCounts.get(c.slug) || 0) + 1));
    const concepts = [];
    for (const c of candidates) {
        if (slugCounts.get(c.slug) > 1) {
            console.warn(`Warning: Duplicate concept slug "${c.slug}" (concept "${c.title}", id: ${c.id}). Skipping.`);
            continue;
        }
        concepts.push(c);
    }

    // タイトル重複: [概念名] のリンク先は先勝ち
    const seenTitles = new Set();
    for (const c of concepts) {
        const key = normalizeConceptKey(c.title);
        if (seenTitles.has(key)) {
            console.warn(`Warning: Duplicate concept title "${c.title}" (slug: ${c.slug}). Auto-linking will use the first concept only.`);
        }
        seenTitles.add(key);
    }

    return concepts;
}

// 概念タイトルにマッチする正規表現のソースを作る。
//  - htmlMode: HTML中のテキスト用。& < > " ' はエスケープ済み/未エスケープの両方にマッチさせる
//  - タイトルの先頭/末尾が英数字(ASCII)の場合は、単語の途中でのマッチを防ぐ
//    (日本語など単語区切りの無い文字は、長いタイトル優先ルールで誤変換を防ぐ)
const HTML_CHAR_VARIANTS = {
    '&': '(?:&amp;|&)',
    '<': '(?:&lt;|<)',
    '>': '(?:&gt;|>)',
    '"': '(?:&quot;|")',
    "'": "(?:&#0?39;|&apos;|')"
};
function buildTitlePatternSource(title, htmlMode) {
    let src = '';
    for (const ch of title) {
        if (htmlMode && HTML_CHAR_VARIANTS[ch]) src += HTML_CHAR_VARIANTS[ch];
        else src += escapeRegExp(ch);
    }
    const chars = [...title];
    const isWordChar = (ch) => /[A-Za-z0-9_]/.test(ch);
    const pre  = isWordChar(chars[0]) ? '(?<![A-Za-z0-9_])' : '';
    const post = isWordChar(chars[chars.length - 1]) ? '(?![A-Za-z0-9_])' : '';
    return pre + src + post;
}

/**
 * 本文HTML中の [概念名] を、概念ページへのリンクに変換する関数を作る。
 *  - 概念ページが存在する場合:     [ほげ] -> <a href="/concepts/{slug}.html">ほげ</a>
 *  - 概念ページが存在しない場合:   [ほげ] -> ほげ (カッコを外して通常のテキストにする)
 *  - 素の「ほげ」(カッコ無し) は変換しない (自動リンクはしない)
 *  - 変換するのはテキストノードのみ。タグ・属性値、<a> / <pre> / <code> / <script> / <style> /
 *    <textarea> / <button> の内側は変換しない
 *  - [[...]] (二重カッコ)、[^...] (脚注)、[...](...) (Markdownリンク) は対象外
 * 概念が1件も無くても、カッコを外す処理のために常に関数を返す。
 */
function createConceptBracketConverter(concepts) {
    const titleMap = new Map(); // 正規化タイトル -> concept (先勝ち)
    for (const c of concepts) {
        const key = normalizeConceptKey(c.title);
        if (!key || titleMap.has(key)) continue;
        titleMap.set(key, c);
    }

    const BRACKET_REGEX = /(?<!\[)\[([^\[\]\n]+)\](?![\](])/g;
    const TAG_REGEX = /<!--[\s\S]*?-->|<\/?[a-zA-Z][^\s\/>]*(?:"[^"]*"|'[^']*'|[^'">])*>|<\/?[a-zA-Z][^>]*>/g;
    const SKIP_TAGS = ['a', 'pre', 'code', 'script', 'style', 'textarea', 'button'];

    const convertText = (text) => {
        if (!text || text.indexOf('[') === -1) return text;
        return text.replace(BRACKET_REGEX, (match, inner) => {
            if (inner.startsWith('^')) return match;           // 脚注 [^...]
            const key = normalizeConceptKey(inner);
            if (!key) return match;                            // [ ] など中身が空
            const concept = titleMap.get(key);
            return concept
                ? `<a href="/concepts/${concept.slug}.html">${inner}</a>`
                : inner;
        });
    };

    return function convertBrackets(html) {
        try {
            const depth = {};
            SKIP_TAGS.forEach(t => { depth[t] = 0; });
            const isSkipping = () => SKIP_TAGS.some(t => depth[t] > 0);

            let out = '';
            let last = 0;
            let tm;
            TAG_REGEX.lastIndex = 0;
            while ((tm = TAG_REGEX.exec(html)) !== null) {
                const text = html.slice(last, tm.index);
                out += isSkipping() ? text : convertText(text);
                out += tm[0];
                last = tm.index + tm[0].length;

                if (!tm[0].startsWith('<!--')) {
                    const nameMatch = tm[0].match(/^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)/);
                    if (nameMatch) {
                        const name = nameMatch[2].toLowerCase();
                        if (name in depth) {
                            if (nameMatch[1] === '/') depth[name] = Math.max(0, depth[name] - 1);
                            else if (!tm[0].endsWith('/>')) depth[name]++;
                        }
                    }
                }
            }
            const rest = html.slice(last);
            out += isSkipping() ? rest : convertText(rest);
            return out;
        } catch (e) {
            console.warn('Warning: concept bracket conversion failed; leaving body unchanged.', e.message);
            return html;
        }
    };
}

// HTML本文からプレーンテキストを取り出す (概念名の出現判定用)
function htmlToPlainText(html) {
    const withoutScripts = html
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<(script|style)[\s\S]*?<\/\1\s*>/gi, '');
    // タグは改行に置換 (段落をまたいだ偶発的な一致を防ぐ)
    return decodeHtmlEntities(withoutScripts.replace(/<\/?[a-zA-Z][^>]*>/g, '\n'));
}

// 本文(変換前)中のWorkflowy内部リンクが参照している概念UUIDの集合を返す
function collectConceptReferences(rawBody, shortIdToUuidMap, conceptUuidToSlug) {
    const refs = new Set();
    const linkPattern = /<a\s+href=["']https:\/\/workflowy\.com\/#\/([a-zA-Z0-9-]+)["'][^>]*>(.*?)<\/a>/g;
    let m;
    while ((m = linkPattern.exec(rawBody)) !== null) {
        const uuid = shortIdToUuidMap[m[1]];
        if (uuid && conceptUuidToSlug.has(uuid)) refs.add(uuid);
    }
    return refs;
}

/**
 * 概念ごとの「関連するページ」を集める。
 * 次のいずれかを満たす Article/Piece を関連ページとする (重複なし)。
 *   1. 本文中のWorkflowy内部リンクがその概念ノードを参照している (変換前の本文で判定)
 *   2. タイトルまたは本文中に概念タイトルと完全一致する文字列が登場する (素の「ほげ」も [ほげ] も対象)
 *   3. 概念タイトルと同名のタグ (#ほげ) が付いている (大文字小文字は区別しない: #workflowy = Workflowy)
 *
 * @returns {Map<string, Array>} 概念ID -> 日付の新しい順の関連ページ配列
 */
function collectRelatedPages(concepts, articles, pieces, ctx) {
    const conceptUuidToSlug = ctx.conceptUuidToSlug;
    const plainRegexes = concepts.map(c => ({
        concept: c,
        regex: new RegExp(buildTitlePatternSource(normalizeConceptKey(c.title), false), 'u')
    }));

    const related = new Map(concepts.map(c => [c.id, []]));

    const scan = (items, type) => {
        for (const item of items) {
            const isConceptItem = type === 'Concept';
            const rawBody = getBody(ctx.allNodes, { id: item.id });
            const refs = collectConceptReferences(rawBody, ctx.shortIdToUuidMap, conceptUuidToSlug);
            // タイトルと本文の両方を判定対象にする (改行で区切り、タイトル末尾と本文冒頭が連結して偶発的に一致するのを防ぐ)
            const plainText = decodeHtmlEntities(item.title || '') + '\n' + htmlToPlainText(item.body);

            const itemTags = new Set((item.tags || []).map(normalizeTagKey));

            for (const { concept, regex } of plainRegexes) {
                if (isConceptItem && item.id === concept.id) continue; // 自分自身は載せない
                if (refs.has(concept.id) || itemTags.has(normalizeTagKey(concept.title)) || regex.test(plainText)) {
                    related.get(concept.id).push({
                        id: item.id,
                        file: isConceptItem ? item.slug : item.id, // URLに使う名前 (概念ページは slug)
                        title: item.title,
                        date: item.date || '',
                        type,
                        folder: type === 'Article' ? 'articles' : (isConceptItem ? 'concepts' : 'pieces')
                    });
                }
            }
        }
    };
    // 他の概念ページ (本文がリンク・[概念名]・テキストでその概念に触れているもの)。本文が未生成なら対象外
    const conceptItems = concepts
        .filter(c => ctx.conceptBodies && ctx.conceptBodies.has(c.id))
        .map(c => ({ id: c.id, slug: c.slug, title: c.title, body: ctx.conceptBodies.get(c.id), tags: [] }));
    scan(conceptItems, 'Concept');
    scan(articles, 'Article');
    scan(pieces, 'Piece');

    // 概念ページが先頭 (タイトルの五十音順)、そのあとに記事/Pieceを日付の新しい順 (同日はタイトル順)
    for (const list of related.values()) {
        list.sort((a, b) => {
            const aC = a.type === 'Concept', bC = b.type === 'Concept';
            if (aC !== bC) return aC ? -1 : 1;
            if (aC) return a.title.localeCompare(b.title, 'ja');
            if (a.date !== b.date) return a.date < b.date ? 1 : -1;
            return a.title.localeCompare(b.title);
        });
    }
    return related;
}

// 「関連するページ」のHTML (テンプレートの <h2> の直後に入る部分)
function renderRelatedPagesHtml(pages) {
    if (!pages || pages.length === 0) {
        return '<p class="no-related-pages">関連するページはまだありません。</p>';
    }
    const items = pages.map(p => {
        const title = escapeHtml(unescapeHtml(p.title));
        // 並びは 種別 -> タイトル -> (日付)。種別は小文字で表示し、CSS用に type-article / type-piece / type-concept のクラスを付ける
        // (サイト既存の .piece などのクラスと衝突しないよう type- を付けている)。概念ページ (concept) は日付なし
        const type = p.type.toLowerCase();
        const date = type !== 'concept' && p.date ? ` <span class="page-date">(${escapeHtml(p.date)})</span>` : '';
        return `<li>\n<span class="page-type type-${type}">${type}</span>\n<a href="/${p.folder}/${p.file || p.id}.html">${title}</a>${date}\n</li>`;
    }).join('\n');
    return `<ul>\n${items}\n</ul>`;
}

// 名前が空かどうか (HTMLタグ・&nbsp;・ゼロ幅文字・空白だけなら空とみなす)
function isBlankNodeName(name) {
    return (name || '')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/[\s\u200B-\u200D\uFEFF]/g, '') === '';
}

/**
 * Workflowy のバックリンク欄をノード一覧から取り除く。
 *
 * 書き出しデータでは、あるノードのバックリンクは「名前もnoteも空の子ノード」の下に、
 * そのノードへのリンクを含む項目として入っている。これらは本文でも記事でもないので、
 * 欄ごと (配下の全ノードを含めて) 取り除く。
 *   - 「本文が空」ではなく「構造」で判定するため、本文の無いPieceが誤って除外されることはない
 *   - 空ノードであっても、子がどれも親ノードへのリンクを含まなければバックリンク欄とはみなさない
 *     (空行で区切っただけのグループなどを誤って消さない)
 *
 * @returns {Array} バックリンク欄を除いたノード一覧
 */
function removeBacklinkSections(nodes) {
    const byId = new Map();
    const childrenByParent = new Map();
    nodes.forEach(n => {
        byId.set(n.id, n);
        if (!childrenByParent.has(n.parent_id)) childrenByParent.set(n.parent_id, []);
        childrenByParent.get(n.parent_id).push(n);
    });

    const linksTo = (node, shortId) =>
        (node.name || '').includes(`#/${shortId}`) || (node.note || '').includes(`#/${shortId}`);

    const removed = new Set();
    let sections = 0;

    nodes.forEach(node => {
        if (!isBlankNodeName(node.name) || !isBlankNodeName(node.note)) return;
        const parent = byId.get(node.parent_id);
        const children = childrenByParent.get(node.id) || [];
        if (!parent || children.length === 0) return;

        const parentShortId = parent.id.replace(/-/g, '').slice(-12);
        if (!children.some(child => linksTo(child, parentShortId))) return;

        // バックリンク欄とその配下のノードをすべて除外対象にする
        sections++;
        const stack = [node];
        while (stack.length > 0) {
            const cur = stack.pop();
            removed.add(cur);
            (childrenByParent.get(cur.id) || []).forEach(c => stack.push(c));
        }
    });

    if (removed.size > 0) {
        console.log(`Excluded ${removed.size} node(s) in ${sections} Workflowy backlinks section(s).`);
    }
    return nodes.filter(n => !removed.has(n));
}

/**
 * 概念ページの本文HTMLを作る。Article/Pieceと同じ変換処理を通す。
 * (slug を書いた概念ノード自身のnoteは getBody の対象外なので本文には出ない)
 */
function buildConceptBody(concept, ctx) {
    return ctx.convertConceptBrackets(processFootnotes(
        replaceWorkflowyUrls(
            getBody(ctx.allNodes, concept.node),
            ctx.shortIdToUuidMap, ctx.publicUUIDs, ctx.articleUUIDs, ctx.conceptUuidToSlug
        )
    ));
}

/**
 * 概念ページの一覧ページ (/concept.html) を書き出す。
 * concept_index_template.html が無い場合は警告を出して一覧ページだけスキップする。
 */
function generateConceptIndexPage(concepts, headerHtml, footerHtml) {
    if (!fs.existsSync(CONCEPT_INDEX_TEMPLATE_PATH)) {
        console.warn(`Warning: ${CONCEPT_INDEX_TEMPLATE_PATH} not found. Skipping ${CONCEPT_INDEX_OUTPUT}.`);
        return;
    }
    const template = fs.readFileSync(CONCEPT_INDEX_TEMPLATE_PATH, 'utf8');

    // タイトルの五十音順 (日本語ロケール)
    const sorted = [...concepts].sort((a, b) => a.title.localeCompare(b.title, 'ja'));
    const list = '<ul class="concept-list">\n' +
        sorted.map(c => `<li><a href="/${CONCEPT_OUTPUT_DIR}/${c.slug}.html">${escapeHtml(c.title)}</a></li>`).join('\n') +
        '\n</ul>';

    const values = {
        TITLE:       escapeHtml(CONCEPT_INDEX_TITLE),
        DESCRIPTION: escapeHtml(`${CONCEPT_INDEX_TITLE}の一覧 (${sorted.length}件)`),
        BODY:        list,
        HEADER:      headerHtml,
        FOOTER:      footerHtml
    };
    const html = template.replace(
        /\{\{(TITLE|DESCRIPTION|BODY|HEADER|FOOTER)\}\}/g,
        (m, key) => values[key]
    );
    fs.writeFileSync(CONCEPT_INDEX_OUTPUT, html, 'utf8');
    console.log(`${CONCEPT_INDEX_OUTPUT} generated.`);
}

/**
 * concept_template.html を使って /concepts/{slug}.html を書き出す。
 * 失敗しても例外を外に出さず、Article/Piece の生成には影響させない。
 */
function generateConceptPages(concepts, articles, pieces, ctx) {
    try {
        if (concepts.length === 0) {
            console.log('No concept pages to generate.');
            return;
        }
        if (!fs.existsSync(CONCEPT_TEMPLATE_PATH)) {
            console.warn(`Warning: ${CONCEPT_TEMPLATE_PATH} not found. Skipping concept page generation.`);
            return;
        }

        const template   = fs.readFileSync(CONCEPT_TEMPLATE_PATH, 'utf8');
        const headerHtml = fs.readFileSync('header.html', 'utf8');
        const footerHtml = fs.readFileSync('footer.html', 'utf8');

        if (!fs.existsSync(CONCEPT_OUTPUT_DIR)) {
            fs.mkdirSync(CONCEPT_OUTPUT_DIR, { recursive: true });
            console.log(`Created directory: ${CONCEPT_OUTPUT_DIR}/`);
        }

        const relatedMap = ctx.relatedMap || collectRelatedPages(concepts, articles, pieces, ctx);

        let count = 0;
        for (const concept of concepts) {
            // 本文 (data.json 用に main() で生成済み。無ければここで生成する)
            const body = ctx.conceptBodies && ctx.conceptBodies.has(concept.id)
                ? ctx.conceptBodies.get(concept.id)
                : buildConceptBody(concept, ctx);

            const plainText = htmlToPlainText(body).replace(/\s+/g, ' ').trim();
            const description = escapeHtml(plainText ? plainText.substring(0, 120).trim() + '...' : concept.title);

            const values = {
                TITLE:         escapeHtml(concept.title),
                DESCRIPTION:   description,
                BODY:          body,
                RELATED_PAGES: renderRelatedPagesHtml(relatedMap.get(concept.id)),
                INDEX_TITLE:   escapeHtml(CONCEPT_INDEX_TITLE),
                HEADER:        headerHtml,
                FOOTER:        footerHtml
            };
            // 1回の置換で全プレースホルダーを処理 (置換文字列中の $ や {{...}} が再解釈されない)
            const html = template.replace(
                /\{\{(TITLE|DESCRIPTION|BODY|RELATED_PAGES|INDEX_TITLE|HEADER|FOOTER)\}\}/g,
                (m, key) => values[key]
            );

            fs.writeFileSync(path.join(CONCEPT_OUTPUT_DIR, `${concept.slug}.html`), html, 'utf8');
            count++;
        }
        console.log(`Generated ${count} HTML file(s) in ${CONCEPT_OUTPUT_DIR}/`);

        generateConceptIndexPage(concepts, headerHtml, footerHtml);
    } catch (error) {
        console.warn('Warning: concept page generation failed. Article/Piece output is unaffected.', error);
    }
}

// Workflowyからデータを取得する部分
async function main() {
    const WORKFLOWY_API_KEY = process.env.WORKFLOWY_API_KEY;

    if (!WORKFLOWY_API_KEY) {
        console.error('Error: WORKFLOWY_API_KEY environment variable is not set.');
        process.exit(1);
    }

    try {
        const response = await fetch('https://workflowy.com/api/v1/nodes-export', {
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${WORKFLOWY_API_KEY}`,
            },
        });

        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        const data = await response.json();

        // Workflowy のバックリンク欄 (と配下の項目) を、記事・Piece・概念の判定や本文から取り除く
        try {
            data.nodes = removeBacklinkSections(data.nodes);
        } catch (e) {
            console.warn('Warning: failed to exclude backlink sections.', e);
        }

        // Short ID (URL末尾) と Full UUID の対応マップを作成
        const shortIdToUuidMap = {};
        data.nodes.forEach(node => {
            const shortId = node.id.replace(/-/g, '').slice(-12);
            shortIdToUuidMap[shortId] = node.id;
        });

        // #articleタグを持つノードを記事として取得
        const articleNodes = getNodesByTag(data.nodes, 'article');
        // #pieceタグを持つノードをpieceとして取得
        const pieceNodes = getNodesByTag(data.nodes, 'piece');
        
        // 公開される記事のUUIDセットを作成（高速検索用）
        const publicUUIDs = new Set([
            ...articleNodes.map(n => n.id),
            ...pieceNodes.map(n => n.id)
        ]);

        // article/piece のフォルダ振り分け用セット
        const articleUUIDs = new Set(articleNodes.map(n => n.id));

        // #concept タグを持つノードを概念として取得 (失敗しても Article/Piece の生成には影響させない)
        let concepts = [];
        try {
            concepts = collectConcepts(data.nodes, publicUUIDs);
            // テンプレートが無い場合は概念ページを生成しないため、内部リンク変換・[概念名] のリンク化は行わない (リンク切れ防止)
            if (concepts.length > 0 && !fs.existsSync(CONCEPT_TEMPLATE_PATH)) {
                console.warn(`Warning: ${CONCEPT_TEMPLATE_PATH} not found. Skipping concept page generation.`);
                concepts = [];
            }
        } catch (e) {
            console.warn('Warning: failed to collect concept nodes. Skipping concepts.', e);
            concepts = [];
        }
        const conceptUuidToSlug = new Map(concepts.map(c => [c.id, c.slug]));
        // 本文中の [概念名] を概念ページへのリンクに変換 (概念ページが無ければカッコを外してテキストにする)
        const convertConceptBrackets = createConceptBracketConverter(concepts);
        // タグ表示用: 概念タイトル(小文字化) -> slug (同名タイトルは先勝ち)
        const conceptSlugByTitle = new Map();
        concepts.forEach(c => {
            const key = normalizeTagKey(c.title);
            if (key && !conceptSlugByTitle.has(key)) conceptSlugByTitle.set(key, c.slug);
        });
        
        const articles = articleNodes.map(obj => {
            const id = obj.id;
            
            // タイトルからMarkdownリンクを除去
            let rawTitle = obj.name.replace(/#article/g, '').trim();
            const title = stripMarkdownLinks(rawTitle);
            const { date } = getMetadata(obj);
            const tags = getTags(obj.note);
            const body = convertConceptBrackets(processFootnotes(
                replaceWorkflowyUrls(getBody(data.nodes, obj), shortIdToUuidMap, publicUUIDs, articleUUIDs, conceptUuidToSlug)
            ));
            
            return { id, title, date, tags, body };
        });

        const pieces = pieceNodes.map(obj => {
            const id = obj.id;

            // nameからタグを抽出（#piece は除外）
            const tagsFromName = (() => {
                let plainName = unescapeHtml(obj.name);
                plainName = plainName.replace(/<a\s[^>]*>.*?<\/a>/gi, '');
                plainName = plainName.replace(/\[[^\]]*\]\([^\)]*\)/g, '');
                plainName = plainName.replace(/<[^>]*>/g, '');
                const regex = /#([\p{L}\p{N}\-_]+)/gu;
                const tags = [];
                let m;
                while ((m = regex.exec(plainName)) !== null) tags.push(m[1]);
                return [...new Set(tags)].filter(t => t !== 'piece');
            })();

            // タイトルから #piece および他のタグ文字列を除去
            let rawTitle = obj.name.replace(/#[\p{L}\p{N}\-_]+/gu, '').trim();
            const title = stripMarkdownLinks(rawTitle);

            const { date: metaDate } = getMetadata(obj);
            const date = metaDate || new Date((obj.createdAt + 9 * 3600) * 1000).toISOString().slice(0, 10);

            const tagsFromNote = getTags(obj.note);
            const tags = [...new Set([...tagsFromName, ...tagsFromNote])];

            const body = convertConceptBrackets(processFootnotes(
                replaceWorkflowyUrls(getBody(data.nodes, obj), shortIdToUuidMap, publicUUIDs, articleUUIDs, conceptUuidToSlug)
            ));

            return { id, title, date, tags, body };
        });

        // --- 概念ページの本文を作る (data.json にも載せる。失敗しても Article/Piece の生成には影響させない) ---

        const conceptCtx = {
            allNodes: data.nodes,
            shortIdToUuidMap,
            publicUUIDs,
            articleUUIDs,
            conceptUuidToSlug,
            convertConceptBrackets,
            conceptBodies: new Map()
        };
        try {
            concepts.forEach(c => conceptCtx.conceptBodies.set(c.id, buildConceptBody(c, conceptCtx)));
        } catch (e) {
            console.warn('Warning: failed to build concept bodies.', e);
            conceptCtx.conceptBodies = new Map();
        }

        // --- 概念ページの関連ページを集め、逆向き (ページ -> 概念) のバックリンクも作る ---
        const conceptBacklinks = new Map();
        try {
            if (concepts.length > 0) {
                conceptCtx.relatedMap = collectRelatedPages(concepts, articles, pieces, conceptCtx);
                [...concepts]
                    .sort((a, b) => a.title.localeCompare(b.title, 'ja'))
                    .forEach(c => {
                        (conceptCtx.relatedMap.get(c.id) || []).forEach(page => {
                            if (page.type === 'Concept') return; // 記事/Pieceの関連記事リスト用なので、概念ページ同士は除く
                            if (!conceptBacklinks.has(page.id)) conceptBacklinks.set(page.id, []);
                            conceptBacklinks.get(page.id).push({ slug: c.slug, title: c.title });
                        });
                    });
            }
        } catch (e) {
            console.warn('Warning: failed to collect concept backlinks.', e);
            conceptBacklinks.clear();
            delete conceptCtx.relatedMap;
        }

        // --- 既存の処理: data.json と rss.xml を書き出す ---

        const output = {
            articles: articles,
            pieces: pieces
        };
        // 概念ページ (検索用)。概念が1件も無いときは従来どおりのキー構成のままにする
        if (concepts.length > 0 && conceptCtx.conceptBodies.size === concepts.length) {
            output.concepts = concepts.map(c => ({
                slug: c.slug,
                title: c.title,
                body: conceptCtx.conceptBodies.get(c.id)
            }));
        }

        fs.writeFileSync('data.json', JSON.stringify(output, null, '\t'));
        console.log('data.json generated.');

        // ニュースエントリを保持しつつ rss.xml を生成
        const rssFeed = generateRSS(articles);
        fs.writeFileSync('rss.xml', rssFeed);
        console.log('rss.xml generated.');

        // --- 記事一覧HTMLフラグメントを生成する ---

        generateArticleListHtml(articles);

        // --- 概念ページを生成する (article_template.html の有無とは独立) ---

        generateConceptPages(concepts, articles, pieces, conceptCtx);

        // --- 静的HTMLファイルを生成する ---

        // article_template.html が存在しない場合はスキップ（後方互換）
        const templatePath = 'article_template.html';
        if (!fs.existsSync(templatePath)) {
            console.warn(`Warning: ${templatePath} not found. Skipping static HTML generation.`);
            return;
        }

        const template   = fs.readFileSync(templatePath, 'utf8');
        const headerHtml = fs.readFileSync('header.html', 'utf8');
        const footerHtml = fs.readFileSync('footer.html', 'utf8');

        // 関連記事生成用に全コンテンツを統合
        const allItems = [...articles, ...pieces];

        generateStaticHtmlFiles(articles, 'articles', template, allItems, articleUUIDs, headerHtml, footerHtml, conceptSlugByTitle, conceptBacklinks);
        generateStaticHtmlFiles(pieces,   'pieces',  template, allItems, articleUUIDs, headerHtml, footerHtml, conceptSlugByTitle, conceptBacklinks);

        console.log('Static HTML generation complete.');

    } catch (error) {
        console.error('Error fetching data:', error);
        process.exit(1);
    }
}

main();
