-- Run with: nvim --headless -u NONE -l nvim/.config/nvim/tests/format.test.lua
-- Requires conform.nvim and Mason's prettierd/eslint_d installations.
local config_dir = vim.fs.dirname(vim.fs.dirname(debug.getinfo(1, 'S').source:sub(2)))
local data_dir = vim.fn.stdpath 'data'
vim.opt.runtimepath:prepend(data_dir .. '/lazy/conform.nvim')
vim.env.PATH = data_dir .. '/mason/bin:' .. vim.env.PATH

local root = vim.fn.tempname()
local function write(path, lines)
    vim.fn.mkdir(vim.fs.dirname(path), 'p')
    vim.fn.writefile(lines, path)
end

local function run()
    local opts = dofile(config_dir .. '/lua/plugins/format.lua')[1].opts
    local conform = require 'conform'
    conform.setup(opts)
    assert(vim.fn.executable 'prettierd' == 1, 'prettierd is required')
    assert(vim.fn.executable 'eslint_d' == 1, 'eslint_d is required')

    local source = 'let value={text:"hello"};console.log(value)'
    local prettier = { '{"semi":false,"singleQuote":true}' }
    local eslint = {
        'export default [{',
        '  files: ["**/*.{js,jsx,ts,tsx}"],',
        '  rules: { "prefer-const": "error" },',
        '}];',
    }

    local function check(name, configs, ft, extension, expected_formatters, expected_lines)
        local dir = root .. '/' .. name
        for path, content in pairs(configs) do
            write(dir .. '/' .. path, content)
        end
        local file = dir .. '/src/example.' .. extension
        write(file, { source })
        vim.cmd.edit(vim.fn.fnameescape(file))
        vim.bo.filetype = ft
        local names = vim.tbl_map(function(formatter)
            return formatter.name
        end, conform.list_formatters_to_run(0))
        assert(vim.deep_equal(names, expected_formatters), name .. ': ' .. vim.inspect(names))
        vim.cmd.write()
        local actual = vim.fn.readfile(file)
        assert(vim.deep_equal(actual, expected_lines), name .. ': ' .. vim.inspect(actual))
        vim.cmd.bwipeout()
        print('PASS: ' .. name)
    end

    for _, filetype in ipairs {
        { 'javascript', 'js' },
        { 'javascriptreact', 'jsx' },
        { 'typescript', 'ts' },
        { 'typescriptreact', 'tsx' },
    } do
        check('both-' .. filetype[1], { ['.prettierrc'] = prettier, ['eslint.config.mjs'] = eslint },
            filetype[1], filetype[2], { 'prettierd_project', 'eslint_d_project' },
            { "const value = { text: 'hello' }", 'console.log(value)' })
    end
    check('prettier-only', { ['.prettierrc'] = prettier }, 'javascript', 'js', { 'prettierd_project' },
        { "let value = { text: 'hello' }", 'console.log(value)' })
    check('eslint-only', { ['eslint.config.mjs'] = eslint }, 'javascript', 'js', { 'eslint_d_project' },
        { 'const value={text:"hello"};console.log(value)' })
    check('unconfigured', {}, 'javascript', 'js', {}, { source })
    check('package-prettier', { ['package.json'] = { '{"prettier":{"semi":false,"singleQuote":true}}' } },
        'javascript', 'js', { 'prettierd_project' }, { "let value = { text: 'hello' }", 'console.log(value)' })
end

local ok, err = xpcall(run, debug.traceback)
vim.fn.delete(root, 'rf')
if not ok then
    io.stderr:write(err .. '\n')
    vim.cmd 'cquit 1'
end
vim.cmd 'qall!'
