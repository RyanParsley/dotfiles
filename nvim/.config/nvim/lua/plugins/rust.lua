return {
    {
        'mrcjkb/rustaceanvim',
        version = '^9', -- Recommended for Neovim 0.12+
        ft = { 'rust' },
        lazy = false, -- This plugin is already lazy
        ['rust-analyzer'] = {
            cargo = {
                allFeatures = true,
            },
        },
        dependencies = {
            'mfussenegger/nvim-dap',
        },
        config = function()
            vim.g.rustaceanvim = function()
                return {
                    server = {
                        cmd = { 'rust-analyzer' },
                        settings = {
                            ['rust-analyzer'] = {
                                cargo = {
                                    allFeatures = true,
                                    loadOutDirsFromCheck = true,
                                },
                                -- Diagnostics come from bacon-ls (clippy via bacon).
                                -- Disabling both the native ones and the cargo
                                -- check flycheck keeps rust-analyzer from
                                -- publishing a second copy of the same errors.
                                diagnostics = { enable = false },
                                checkOnSave = false,
                                inlayHints = {
                                    typeHints = { enable = true },
                                    parameterHints = { enable = true },
                                },
                                procMacro = {
                                    ignored = {
                                        leptos_macro = { 'server' },
                                    },
                                },
                            },
                        },
                    },
                }
            end
        end,
    },
    {
        'saecki/crates.nvim',
        tag = 'stable',
        config = function() end,
    },
}
