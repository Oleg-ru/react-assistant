const vscode = require('vscode');
const path = require('path');
const fs = require('fs');

function activate(context) {
    console.log('React App Assistant activated');

    const provider = new ReactAppProvider(context.extensionUri);
    
    // Регистрируем панель
    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(
            ReactAppProvider.viewType,
            provider
        )
    );

    // Команда для отправки кода в React app
    context.subscriptions.push(
        vscode.commands.registerCommand('react-app.sendCode', () => {
            const editor = vscode.window.activeTextEditor;
            if (editor) {
                const selection = editor.selection;
                const text = editor.document.getText(selection);
                provider.sendCodeToApp(text);
                vscode.window.showInformationMessage('Code sent to React App');
            } else {
                vscode.window.showWarningMessage('No active editor found');
            }
        })
    );
}

class ReactAppProvider {
    static viewType = 'react-app-view';
    
    constructor(_extensionUri) {
        this._extensionUri = _extensionUri;
        this._view = null;
    }

    resolveWebviewView(webviewView, context, _token) {
        this._view = webviewView;

        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [
                vscode.Uri.joinPath(this._extensionUri),
                vscode.Uri.joinPath(this._extensionUri, 'dist'),
                vscode.Uri.joinPath(this._extensionUri, 'dist', 'assets'),
                vscode.Uri.joinPath(this._extensionUri, 'dist', 'static'),
                vscode.Uri.joinPath(this._extensionUri, 'dist', 'public')
            ],
            // Разрешаем загрузку ресурсов
            enableCommandUris: true
        };

        webviewView.webview.html = this._getHtmlForWebview(webviewView.webview);

        // Обрабатываем сообщения ИЗ React приложения
        webviewView.webview.onDidReceiveMessage(data => {
            switch (data.type) {
                case 'insertCode':
                    this._insertCodeToEditor(data.code);
                    break;
                case 'showInfo':
                    vscode.window.showInformationMessage(data.message);
                    break;
                case 'log':
                    console.log('React App:', data.message);
                    break;
                case 'error':
                    vscode.window.showErrorMessage(data.message);
                    break;
            }
        });
    }

    // Отправляем код ИЗ редактора В React приложение
    sendCodeToApp(code) {
        if (this._view) {
            this._view.webview.postMessage({
                type: 'codeFromEditor',
                code: code
            });
        }
    }

    // Вставляем код ИЗ React приложения В редактор
    _insertCodeToEditor(code) {
        const editor = vscode.window.activeTextEditor;
        if (editor) {
            editor.edit(editBuilder => {
                if (editor.selection.isEmpty) {
                    editBuilder.insert(editor.selection.active, code);
                } else {
                    editBuilder.replace(editor.selection, code);
                }
            }).then(success => {
                if (success) {
                    vscode.window.showInformationMessage('Code inserted from React App');
                }
            });
        }
    }

    _getHtmlForWebview(webview) {
        try {
            const htmlPath = path.join(__dirname, 'dist', 'index.html');
            
            if (!fs.existsSync(htmlPath)) {
                return this._getFallbackHtml('dist/index.html not found.');
            }
    
            let html = fs.readFileSync(htmlPath, 'utf8');
    
            // Добавляем CSP для разрешения SVG
            html = this._addCSP(html, webview);
            
            // Исправляем пути
            html = this._fixResourcePaths(html, webview);
            
            // Добавляем интеграцию
            html = this._addVSCodeIntegration(html);
    
            return html;
    
        } catch (error) {
            return this._getFallbackHtml(`Error: ${error.message}`);
        }
    }
    
    _addCSP(html, webview) {
        const csp = `
            <meta http-equiv="Content-Security-Policy" 
                  content="default-src 'self' 'unsafe-inline' 'unsafe-eval' vscode-resource: vscode-webview:;
                          img-src 'self' 'unsafe-inline' data: vscode-resource: vscode-webview: https:;
                          style-src 'self' 'unsafe-inline' vscode-resource: vscode-webview:;
                          script-src 'self' 'unsafe-inline' 'unsafe-eval' vscode-resource: vscode-webview:;
                          connect-src 'self' vscode-resource: vscode-webview:;">
        `;
        
        // Вставляем CSP в head
        if (html.includes('</head>')) {
            html = html.replace('</head>', `${csp}</head>`);
        } else {
            html = csp + html;
        }
        
        return html;
    }

    _fixResourcePaths(html, webview) {
        // Исправляем ВСЕ пути к ресурсам
        const resourceProcessors = [
            // Абсолютные пути (/static/ -> static/)
            (match, attr, url) => {
                const resourceUri = webview.asWebviewUri(
                    vscode.Uri.joinPath(this._extensionUri, 'dist', url)
                );
                return `${attr}="${resourceUri}"`;
            },
            // Относительные пути (static/ -> dist/static/)
            (match, attr, url) => {
                if (url.startsWith('http') || url.startsWith('data:') || url.startsWith('#') || url.startsWith('vscode-webview://')) {
                    return match;
                }
                const resourceUri = webview.asWebviewUri(
                    vscode.Uri.joinPath(this._extensionUri, 'dist', url)
                );
                return `${attr}="${resourceUri}"`;
            }
        ];
    
        // Обрабатываем src и href атрибуты
        resourceProcessors.forEach(processor => {
            html = html.replace(/(src|href)="([^"]*)"/g, processor);
        });
    
        // Дополнительно обрабатываем CSS url()
        html = html.replace(/url\(['"]?([^'")]*)['"]?\)/g, (match, url) => {
            if (url.startsWith('http') || url.startsWith('data:') || url.startsWith('vscode-webview://')) {
                return match;
            }
            const resourceUri = webview.asWebviewUri(
                vscode.Uri.joinPath(this._extensionUri, 'dist', url)
            );
            return `url("${resourceUri}")`;
        });
    
        return html;
    }

    _addVSCodeIntegration(html) {
        const integrationScript = `
            <script>
                // VS Code Integration
                (function() {
                    // Инициализация VS Code API
                    if (typeof acquireVsCodeApi !== 'undefined') {
                        window.vscode = acquireVsCodeApi();
                        console.log('VS Code integration loaded');
                        
                        // Глобальная функция для отправки сообщений в VS Code
                        window.sendToVSCode = function(message) {
                            if (window.vscode) {
                                window.vscode.postMessage(message);
                            }
                        };

                        // Слушаем сообщения от VS Code
                        window.addEventListener('message', (event) => {
                            const message = event.data;
                            
                            // Передаем сообщение в React приложение
                            if (window.handleVSCodeMessage) {
                                window.handleVSCodeMessage(message);
                            }
                            
                            // Альтернативный способ: глобальное событие
                            window.dispatchEvent(new CustomEvent('vscode-message', {
                                detail: message
                            }));
                        });

                        // Уведомляем о готовности
                        window.vscodeReady = true;
                    } else {
                        console.log('Running outside VS Code');
                        window.vscodeReady = false;
                    }
                })();
            </script>
            </body>
        `;

        return html.replace('</body>', integrationScript);
    }

    _getFallbackHtml(message) {
        return `
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <title>React App Assistant</title>
                <style>
                    body {
                        font-family: var(--vscode-font-family);
                        background: var(--vscode-editor-background);
                        color: var(--vscode-editor-foreground);
                        padding: 20px;
                        display: flex;
                        flex-direction: column;
                        align-items: center;
                        justify-content: center;
                        height: 100vh;
                        text-align: center;
                    }
                    .icon { font-size: 48px; margin-bottom: 20px; }
                    .message { 
                        background: var(--vscode-inputValidation-errorBackground);
                        border: 1px solid var(--vscode-inputValidation-errorBorder);
                        padding: 20px;
                        border-radius: 5px;
                        max-width: 400px;
                    }
                </style>
            </head>
            <body>
                <div class="icon">⚠️</div>
                <div class="message">
                    <h3>React App Not Found</h3>
                    <p>${message}</p>
                    <p><strong>How to fix:</strong></p>
                    <ol style="text-align: left; margin: 15px 0;">
                        <li>Build your React app: <code>npm run build</code></li>
                        <li>Copy all files from build folder to dist/ folder</li>
                        <li>Reload VS Code window</li>
                    </ol>
                </div>
            </body>
            </html>
        `;
    }
}

exports.activate = activate;

function deactivate() {}

module.exports = {
    activate,
    deactivate
};