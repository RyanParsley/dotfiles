return {
    {
        'stevearc/conform.nvim',
        event = { 'BufReadPost', 'BufWritePost', 'BufNewFile' },
        dependencies = { 'mason.nvim' },
        lazy = true,
        cmd = 'ConformInfo',
        keys = {
            {
                '<leader>f',
                function()
                    require('conform').format {
                        async = true,
                        lsp_format = 'fallback',
                    }
                end,
                mode = '',
                desc = '[F]ormat buffer',
            },
        },
        opts = {
            formatters_by_ft = {
                lua = { 'stylua' },
                fish = { 'fish_indent' },
                sh = { 'shfmt' },
                java = { 'google-java-format' },
                javascript = { 'prettierd_project', 'eslint_d_project' },
                javascriptreact = { 'prettierd_project', 'eslint_d_project' },
                typescript = { 'prettierd_project', 'eslint_d_project' },
                typescriptreact = { 'prettierd_project', 'eslint_d_project' },
                ['markdown'] = { 'prettierd', 'prettier', stop_after_first = true },
                ['markdown.mdx'] = { 'prettierd', 'prettier', stop_after_first = true },
                python = { 'isort', 'black' },
                nix = { 'nixfmt' },
            },
            -- JS/TS: Prettier only where the project configures it, then the project's ESLint
            -- fixes, so a saved file is what that project's linter accepts.
            formatters = {
                prettierd_project = { inherit = 'prettierd', require_cwd = true },
                eslint_d_project = {
                    inherit = 'eslint_d',
                    require_cwd = true,
                    cwd = function(self, ctx)
                        return require('conform.util').root_file {
                            'eslint.config.js',
                            'eslint.config.mjs',
                            'eslint.config.cjs',
                            'eslint.config.ts',
                            'eslint.config.mts',
                            'eslint.config.cts',
                            '.eslintrc',
                            '.eslintrc.js',
                            '.eslintrc.cjs',
                            '.eslintrc.json',
                            '.eslintrc.yaml',
                            '.eslintrc.yml',
                        }(self, ctx)
                    end,
                },
            },
            default_format_opts = {
                lsp_format = 'fallback',
            },
            format_on_save = {
                -- Allow both daemons to start on the first save.
                timeout_ms = 3000,
            },
        },
    },
    {
        'mfussenegger/nvim-lint',
        event = { 'BufReadPost', 'BufWritePost', 'BufNewFile' },
        opts = {
            linters_by_ft = {
                fish = { 'fish' },
                markdown = { 'markdownlint-cli2' },
                java = { 'checkstyle' },
                javascript = { 'eslint_d' },
                typescript = { 'eslint_d' },
                nix = { 'nix', 'statix' },
            },
        },
        config = function(_, opts)
            local lint = require 'lint'
            lint.linters_by_ft = opts.linters_by_ft

            -- nvim-lint installs no autocmds of its own; try_lint() must be
            -- triggered by hand. Lint on write, mirroring conform's
            -- format_on_save above.
            vim.api.nvim_create_autocmd('BufWritePost', {
                desc = 'nvim-lint: re-lint the buffer after a write',
                callback = function()
                    lint.try_lint()
                end,
            })
        end,
    },
}
