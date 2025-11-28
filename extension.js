const vscode = require('vscode');
const path = require('path');
const fs = require('fs');

function activate(context) {
    const provider = new ReactAppProvider(context.extensionUri);

    context.subscriptions.push(
        vscode.window.registerWebviewViewProvider(
            ReactAppProvider.viewType,
            provider
        )
    );
}

class ReactAppProvider {
    static viewType = 'react-app-view';

    constructor(_extensionUri) {
        this._extensionUri = _extensionUri;
    }

    resolveWebviewView(webviewView) {
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [this._extensionUri]
        };

        // Загружаем ваш собранный index.html
        const htmlPath = path.join(__dirname, 'dist', 'index.html');
        let html = fs.readFileSync(htmlPath, 'utf8');

        // Исправляем пути к ресурсам
        html = html.replace(/(src|href)="\/([^"]*)"/g, (match, attr, url) => {
            const resourceUri = webviewView.webview.asWebviewUri(
                vscode.Uri.joinPath(this._extensionUri, 'dist', url)
            );
            return `${attr}="${resourceUri}"`;
        });

        // Добавляем связь с VS Code
        html = html.replace('</body>', `
            <script>
                // Глобальные функции для связи с VS Code
                window.vscode = acquireVsCodeApi();
                
                window.sendToVSCode = function(message) {
                    window.vscode.postMessage(message);
                };

                // Слушаем сообщения от VS Code
                window.addEventListener('message', event => {
                    const message = event.data;
                    // Передаем в ваше React приложение
                    if (window.handleVSCodeMessage) {
                        window.handleVSCodeMessage(message);
                    }
                });
            </script>
            </body>
        `);

        webviewView.webview.html = html;

        // Обрабатываем сообщения ИЗ вашего React приложения
        webviewView.webview.onDidReceiveMessage(data => {
            switch (data.type) {
                case 'insertCode':
                    this._insertCode(data.code);
                    break;
                case 'showInfo':
                    vscode.window.showInformationMessage(data.message);
                    break;
            }
        });
    }

    _insertCode(code) {
        const editor = vscode.window.activeTextEditor;
        if (editor) {
            editor.edit(editBuilder => {
                editBuilder.insert(editor.selection.active, code);
            });
        }
    }
}

exports.activate = activate;